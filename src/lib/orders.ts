import { sql, withSeller, type Tx } from "./db";
import { decrypt, encrypt } from "./crypto";
import { maskRecipient } from "./mask";
import { sendMail } from "./mailer";
import { hasFeature, type PlanId } from "./plans";
import { linkUrl } from "./suppliers";
import type { Recipient } from "./temu";
import { PLATFORMS as PLATFORM_NAMES, credsOf, market, type MarketCreds, type MarketOrderLine, type Platform } from "./markets";
import { autoOrderCandidates, autoPay } from "./automation";

export type OrderRow = {
  id: string; temu_parent_order_sn: string; temu_order_sn: string; goods_name: string; spec: string; quantity: number;
  recipient_masked: string; status: "new" | "ordered" | "manual" | "canceled"; is_test: boolean; ordered_at: Date;
  product_id: string | null; supplier_id: string | null; supplier_name: string | null;
  po_id: string | null; po_status: "sent" | "shipped" | "pushed" | "push_failed" | "canceled" | null;
  carrier: string | null; tracking_number: string | null; push_error: string | null; cost_krw: number | null;
  pay_hold_reason: string | null; payout_id: string | null; cancel_reason: string | null; ship_by: Date;
  platform: Platform; temu_goods_id: string | null;
};

/** 테무 발송 기한. 아직 공급사가 안 보낸 주문만: 지났으면 late, 24시간 안이면 soon. */
export function shipUrgency(o: Pick<OrderRow, "status" | "po_status" | "ship_by">, now = Date.now()): "late" | "soon" | null {
  const open = o.status === "new" || (o.status === "ordered" && o.po_status === "sent");
  if (!open) return null;
  const left = new Date(o.ship_by).getTime() - now;
  return left < 0 ? "late" : left < 864e5 ? "soon" : null;
}

export const CARRIERS = ["CJ대한통운", "한진택배", "롯데택배", "우체국택배", "로젠택배", "경동택배", "대신택배", "일양로지스", "합동택배", "CU편의점택배", "GS Postbox"];

export const listOrders = (sellerId: string) =>
  withSeller(sellerId, (tx) => tx<OrderRow[]>`
    select o.*, coalesce(po.supplier_id, p.supplier_id) as supplier_id, s.name as supplier_name,
      po.id as po_id, po.status as po_status, po.carrier, po.tracking_number, po.push_error,
      coalesce(po.cost_krw, p.cost_krw * o.quantity) as cost_krw, po.pay_hold_reason, po.payout_id,
      coalesce(o.ship_by, o.ordered_at + make_interval(days => coalesce(sc.shipment_limit_day, 2))) as ship_by
    from orders o
    left join purchase_orders po on po.order_id = o.id
    left join products p on p.id = o.product_id
    left join store_connections sc on sc.platform = o.platform
    left join suppliers s on s.id = coalesce(po.supplier_id, p.supplier_id)
    order by o.ordered_at desc limit 300`);

type ConnRow = { platform: Platform; test_mode: boolean; access_token_enc: string | null; creds_enc: string | null };

/** 실제로 연결된(테스트 모드 아닌) 판매처들. */
async function liveMarkets(tx: Tx): Promise<MarketCreds[]> {
  const rows = await tx<ConnRow[]>`select platform, test_mode, access_token_enc, creds_enc from store_connections`;
  return rows.map((c) => credsOf({
    platform: c.platform, test_mode: c.test_mode,
    access_token: c.access_token_enc ? decrypt(c.access_token_enc) : null, creds: c.creds_enc ? JSON.parse(decrypt(c.creds_enc)) : null,
  })).filter((m): m is MarketCreds => !!m);
}

/** 주문을 넣는다. 상품은 직접 준 것 → 테무 상품번호 → 셀러가 이어 둔 판매처 상품번호 순으로 찾는다. */
async function insertOrder(tx: Tx, sellerId: string, platform: Platform, o: Omit<MarketOrderLine, "shipBy" | "ref" | "orderedAt"> & {
  productId: string | null; isTest: boolean; orderedAt?: Date; shipBy?: Date | null; ref?: MarketOrderLine["ref"];
}) {
  const r = await tx`
    insert into orders (seller_id, platform, temu_parent_order_sn, temu_order_sn, temu_goods_id, temu_sku_id, product_id,
      goods_name, spec, quantity, recipient_enc, recipient_masked, is_test, ordered_at, ship_by, market_ref)
    values (${sellerId}, ${platform}, ${o.parentOrderSn}, ${o.orderSn}, ${o.goodsId}, ${o.skuId},
      coalesce(${o.productId}::uuid,
        (select id from products where ${platform} = 'temu' and temu_goods_id = ${o.goodsId} limit 1),
        (select product_id from product_links where platform = ${platform} and market_goods_id = ${o.goodsId})),
      ${o.goodsName}, ${o.spec}, ${o.quantity}, ${encrypt(JSON.stringify(o.recipient))}, ${maskRecipient(o.recipient)},
      ${o.isTest}, ${o.orderedAt ?? new Date()}, ${o.shipBy ?? null}, ${tx.json(o.ref ?? {})})
    on conflict (seller_id, platform, temu_order_sn) do nothing`;
  return r.count;
}

/**
 * 판매처 상품을 셀러픽 상품에 잇는다(쿠팡·네이버 상품은 셀러픽 밖에서 올린 것이라 공급사를 모름).
 * 같은 판매처 상품의 다른 새 주문에도 바로 붙이고, 다음 주문부터는 자동으로 붙는다.
 */
export async function linkOrderProduct(sellerId: string, orderId: string, productId: string) {
  await withSeller(sellerId, async (tx) => {
    const [o] = await tx`select platform, temu_goods_id from orders where id = ${orderId} and status = 'new'`;
    const [p] = await tx`select id from products where id = ${productId}`;
    if (!o || !p) throw new Error("주문이나 상품을 찾을 수 없어요");
    await tx`update orders set product_id = ${productId} where id = ${orderId}`;
    if (!o.temu_goods_id) return;
    await tx`
      insert into product_links (seller_id, platform, market_goods_id, product_id) values (${sellerId}, ${o.platform}, ${o.temu_goods_id}, ${productId})
      on conflict (seller_id, platform, market_goods_id) do update set product_id = excluded.product_id`;
    await tx`update orders set product_id = ${productId} where platform = ${o.platform} and temu_goods_id = ${o.temu_goods_id} and status = 'new'`;
  });
}

/**
 * 연결된 판매처마다 새 주문을 가져오고 취소를 반영한다. 한 판매처가 실패해도 나머지는 계속하고,
 * 실패는 그 판매처 연결에 남긴다. 연결된 곳이 없으면(모두 테스트 모드) 0.
 */
export async function syncOrders(sellerId: string, plan: PlanId): Promise<number> {
  if (!hasFeature(plan, "orderSync")) throw new Error("주문 수집은 스탠다드 요금제부터 쓸 수 있어요");
  const markets = await withSeller(sellerId, liveMarkets);
  let added = 0;
  const errors: string[] = [];
  for (const m of markets) {
    try {
      added += await pullOrders(sellerId, m);
      await syncCancellations(sellerId, m);
      await withSeller(sellerId, (tx) => tx`
        update store_connections set last_sync_at = now(), last_sync_error = null where platform = ${m.platform}`);
    } catch (e) {
      const msg = (e as Error).message.slice(0, 300);
      errors.push(msg);
      await withSeller(sellerId, (tx) => tx`update store_connections set last_sync_error = ${msg} where platform = ${m.platform}`);
    }
  }
  if (added) await runAutoOrder(sellerId, plan);
  if (errors.length && errors.length === markets.length) throw new Error(errors.join(" / "));
  return added;
}

async function pullOrders(sellerId: string, m: MarketCreds) {
  const lines = await market.fetchNew(m, new Date(Date.now() - (m.platform === "temu" ? 14 : 3) * 864e5));
  let added = 0;
  for (const l of lines) {
    added += await withSeller(sellerId, (tx) => insertOrder(tx, sellerId, m.platform, { ...l, productId: null, isTest: false }));
  }
  return added;
}

/** 연결 전에도 흐름을 끝까지 볼 수 있게 가짜 주문을 만든다. 송장도 테무로 보내지 않는다. */
export async function createTestOrder(sellerId: string, plan: PlanId = "free") {
  await withSeller(sellerId, async (tx) => {
    const [p] = await tx`select id, title, detail, temu_goods_id from products order by (supplier_id is null), created_at desc limit 1`;
    if (!p) throw new Error("상품을 먼저 하나 등록해 주세요");
    const n = Date.now().toString().slice(-8);
    await insertOrder(tx, sellerId, "temu", {
      parentOrderSn: `TEST-PO-${n}`, orderSn: `TEST-${n}`, goodsId: p.temu_goods_id, skuId: null, productId: p.id,
      goodsName: p.detail?.goodsName ?? p.title, spec: "기본", quantity: 1, isTest: true,
      recipient: { name: "김테스트", phone: "010-1234-5678", postCode: "06236", address: "서울 강남구 테헤란로 123 4층" },
    });
  });
  await runAutoOrder(sellerId, plan);
}

/** 자동 발주가 켜져 있으면 조건 맞는 새 주문을 바로 발주한다. */
export async function runAutoOrder(sellerId: string, plan: PlanId) {
  const ids = await autoOrderCandidates(sellerId, plan);
  return ids.length ? (await approveOrders(sellerId, plan, ids)).sent : 0;
}

/**
 * 승인한 주문을 공급사에 발주한다. 발주는 주문당 하나(order_id 유일)라 두 번 눌러도 한 번만 나간다.
 * 공급사가 정해지지 않은 상품은 건너뛰고 알려 준다.
 */
export async function approveOrders(sellerId: string, plan: PlanId, orderIds: string[]) {
  if (!hasFeature(plan, "approvalOrder")) throw new Error("발주는 스탠다드 요금제부터 쓸 수 있어요");
  const sent: string[] = [], skipped: string[] = [];
  await withSeller(sellerId, async (tx) => {
    for (const id of orderIds) {
      const [o] = await tx`
        select o.id, o.goods_name, p.supplier_id, coalesce(p.cost_krw, 0) * o.quantity as cost
        from orders o left join products p on p.id = o.product_id
        where o.id = ${id} and o.status = 'new' for update of o`;
      if (!o) continue;
      if (!o.supplier_id) { skipped.push(o.goods_name); continue; }
      const r = await tx`
        insert into purchase_orders (seller_id, supplier_id, order_id, cost_krw)
        values (${sellerId}, ${o.supplier_id}, ${o.id}, ${o.cost}) on conflict (order_id) do nothing`;
      await tx`update orders set status = 'ordered' where id = ${o.id}`;
      if (r.count) sent.push(o.id);
    }
  });
  if (sent.length) {
    await autoPay(sellerId, plan, sent);
    await notifyEmailSuppliers(sellerId, sent).catch((e) => console.error("발주 메일 실패", e));
  }
  return { sent: sent.length, skipped };
}

export const csvCell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

/** 공급사에게 넘길 발주서(엑셀에서 열리는 CSV). 여기서만 고객 정보를 푼다. */
export async function purchaseSheet(sellerId: string, supplierId: string, onlyPoIds?: string[]) {
  const rows = await openPurchaseOrders(sellerId, supplierId, onlyPoIds);
  const head = ["주문번호", "상품명", "옵션", "수량", "받는분", "연락처", "우편번호", "주소"];
  const body = rows.map((r) => [r.temu_order_sn, r.goods_name, r.spec, r.quantity, r.recipient.name, r.recipient.phone, r.recipient.postCode, r.recipient.address]);
  return { count: rows.length, csv: "﻿" + [head, ...body].map((l) => l.map(csvCell).join(",")).join("\r\n") };
}

type OpenPoRow = {
  id: string; status: "sent" | "shipped" | "push_failed"; carrier: string | null; tracking_number: string | null;
  temu_order_sn: string; goods_name: string; spec: string; quantity: number; recipient_enc: string; is_test: boolean; sent_at: Date;
};

export async function openPurchaseOrders(sellerId: string, supplierId: string, onlyPoIds?: string[]) {
  const rows = await withSeller(sellerId, (tx) => tx<OpenPoRow[]>`
    select po.id, po.status, po.carrier, po.tracking_number, o.temu_order_sn, o.goods_name, o.spec, o.quantity, o.recipient_enc, o.is_test, po.sent_at
    from purchase_orders po join orders o on o.id = po.order_id
    where po.supplier_id = ${supplierId} and po.status in ('sent', 'shipped', 'push_failed')
      and (${onlyPoIds ?? null}::uuid[] is null or po.id = any(${onlyPoIds ?? null}::uuid[]))
    order by po.sent_at`);
  return rows.map(({ recipient_enc, ...r }) => ({ ...r, recipient: JSON.parse(decrypt(recipient_enc)) as Recipient }));
}

async function notifyEmailSuppliers(sellerId: string, orderIds: string[]) {
  const groups = await withSeller(sellerId, (tx) => tx`
    select s.id, s.name, s.contact_email, s.link_token_enc, array_agg(po.id) as po_ids, se.name as seller_name
    from purchase_orders po join suppliers s on s.id = po.supplier_id join sellers se on se.id = po.seller_id
    where po.order_id = any(${orderIds}::uuid[]) and s.connect_type = 'email' and s.contact_email is not null
    group by s.id, se.name`).catch(() => [] as any[]);
  for (const g of groups) {
    const sheet = await purchaseSheet(sellerId, g.id, g.po_ids);
    await sendMail({
      to: g.contact_email,
      subject: `[셀러픽] ${g.seller_name} 발주서 ${sheet.count}건`,
      text: `${g.name} 담당자님, 발주서 ${sheet.count}건을 보내 드려요.\n송장번호는 아래 링크에 입력해 주세요.\n${linkUrl(g)}`,
      attachments: [{ filename: `발주서-${new Date().toISOString().slice(0, 10)}.csv`, content: sheet.csv }],
    });
  }
}

export async function markManual(sellerId: string, orderId: string) {
  await withSeller(sellerId, (tx) => tx`update orders set status = 'manual' where id = ${orderId} and status = 'new'`);
}

/**
 * 송장 입력. 공급사 링크에서 올 때는 supplierId 로 그 공급사 발주만 고칠 수 있다.
 * 입력하자마자 테무 등록을 시도한다.
 */
export async function submitTracking(sellerId: string, poId: string, carrier: string, tracking: string, supplierId?: string) {
  const num = tracking.replace(/[\s-]/g, "");
  if (!CARRIERS.includes(carrier)) throw new Error("택배사를 골라 주세요");
  if (!/^[0-9A-Za-z]{8,20}$/.test(num)) throw new Error("송장번호를 확인해 주세요 (숫자·영문 8~20자)");
  const r = await withSeller(sellerId, (tx) => tx`
    update purchase_orders set status = 'shipped', carrier = ${carrier}, tracking_number = ${num}, shipped_at = now(), push_error = null
    where id = ${poId} and status in ('sent', 'shipped', 'push_failed')
      and (${supplierId ?? null}::uuid is null or supplier_id = ${supplierId ?? null}::uuid)`);
  if (!r.count) throw new Error("이미 테무에 등록된 송장이거나 없는 발주예요");
  await pushTracking(sellerId, poId).catch(() => {}); // 실패는 push_failed 로 남아 셀러 화면에서 다시 시도
}

/** 송장을 그 주문의 판매처에 등록. 테스트 주문이거나 그 판매처가 연결 전이면 실제 호출 없이 등록됨으로 표시한다. */
export async function pushTracking(sellerId: string, poId: string) {
  const job = await withSeller(sellerId, async (tx) => {
    const [x] = await tx`
      update purchase_orders po set push_error = null from orders o
      where po.id = ${poId} and o.id = po.order_id and po.status in ('shipped', 'push_failed')
      returning po.carrier, po.tracking_number, o.platform, o.market_ref, o.temu_parent_order_sn, o.temu_order_sn,
        o.temu_goods_id, o.temu_sku_id, o.quantity, o.is_test`;
    return x ? { x, m: x.is_test ? null : (await liveMarkets(tx)).find((m) => m.platform === x.platform) ?? null } : null;
  });
  if (!job) throw new Error("송장을 받은 발주만 판매처에 등록할 수 있어요");
  const { x, m } = job;
  try {
    if (m) await market.ship(m, {
      parentOrderSn: x.temu_parent_order_sn, orderSn: x.temu_order_sn, goodsId: x.temu_goods_id, skuId: x.temu_sku_id,
      quantity: x.quantity, carrier: x.carrier, trackingNumber: x.tracking_number, ref: x.market_ref,
    });
    await withSeller(sellerId, (tx) => tx`update purchase_orders set status = 'pushed', pushed_at = now() where id = ${poId}`);
  } catch (e) {
    await withSeller(sellerId, (tx) => tx`
      update purchase_orders set status = 'push_failed', push_error = ${(e as Error).message.slice(0, 500)} where id = ${poId}`);
    throw e;
  }
}

/**
 * 송장을 받은 발주 중 아직 지급 안 한 금액을 지급 완료로 묶는다.
 * 돌려받을 돈(취소 환급 대기)이 있으면 이번 지급에서 빼고 정산 차감으로 닫는다.
 */
export async function markPaid(sellerId: string, supplierId: string, memo: string) {
  return withSeller(sellerId, async (tx) => {
    const due = await tx`
      select id, cost_krw from purchase_orders
      where supplier_id = ${supplierId} and status in ('shipped', 'pushed', 'push_failed') and payout_id is null for update`;
    if (!due.length) throw new Error("지급할 발주가 없어요");
    const gross = due.reduce((s, r) => s + r.cost_krw, 0);
    const claims = await tx<{ id: string; amount_krw: number }[]>`select id, amount_krw from supplier_claims where supplier_id = ${supplierId} and status = 'open' order by created_at for update`;
    const offset: { id: string; amount_krw: number }[] = [];
    let amount = gross;
    for (const c of claims) if (c.amount_krw <= amount) { offset.push(c); amount -= c.amount_krw; }
    const [p] = await tx`
      insert into payouts (seller_id, supplier_id, amount_krw, memo)
      values (${sellerId}, ${supplierId}, ${amount}, ${offset.length ? `${memo} (환급 ${gross - amount}원 차감)`.trim() : memo}) returning id`;
    await tx`update purchase_orders set payout_id = ${p.id} where id = any(${due.map((r) => r.id)}::uuid[])`;
    if (offset.length) await tx`
      update supplier_claims set status = 'offset', resolved_payout_id = ${p.id}, resolved_at = now() where id = any(${offset.map((c) => c.id)}::uuid[])`;
    return amount;
  });
}

/**
 * 주문 취소. 공급사가 아직 안 보낸 발주는 같이 취소하고, 이미 지급한 돈은 환급 대기로 남긴다.
 * 이미 보낸 발주는 반품으로 처리해야 해서 여기서 막는다.
 */
export async function cancelOrder(sellerId: string, orderId: string, reason: string) {
  await withSeller(sellerId, async (tx) => {
    const [o] = await tx`select id, status from orders where id = ${orderId} for update`;
    if (!o || o.status === "canceled") return;
    const [po] = await tx`select * from purchase_orders where order_id = ${orderId} for update`;
    if (po && !["sent", "canceled"].includes(po.status)) throw new Error("공급사가 이미 보낸 주문이에요. 반품으로 처리해 주세요");
    await tx`update orders set status = 'canceled', cancel_reason = ${reason} where id = ${orderId}`;
    if (po && po.status === "sent") {
      await tx`update purchase_orders set status = 'canceled' where id = ${po.id}`;
      if (po.payout_id) await tx`
        insert into supplier_claims (seller_id, supplier_id, po_id, amount_krw)
        values (${sellerId}, ${po.supplier_id}, ${po.id}, ${po.cost_krw}) on conflict (po_id) do nothing`;
    }
  });
}

/** 판매처에서 취소된 주문을 찾아 반영한다(공급사가 아직 안 보낸 것만 확인). */
async function syncCancellations(sellerId: string, m: MarketCreds) {
  const open = await withSeller(sellerId, (tx) => tx`
    select o.id, o.temu_order_sn, o.temu_parent_order_sn, o.market_ref from orders o left join purchase_orders po on po.order_id = o.id
    where not o.is_test and o.platform = ${m.platform} and (o.status = 'new' or (o.status = 'ordered' and po.status = 'sent'))`);
  if (!open.length) return;
  const gone = await market.canceled(m, open.map((o) => ({ orderSn: o.temu_order_sn, parentOrderSn: o.temu_parent_order_sn, ref: o.market_ref })));
  for (const o of open) {
    if (gone.has(o.temu_order_sn)) {
      await cancelOrder(sellerId, o.id, `${PLATFORM_NAMES[m.platform]}에서 취소됨`).catch((e) => console.error("취소 반영 실패", o.id, e));
    }
  }
}

/** 환급 대기 정리: 공급사가 돈을 돌려줬거나(refunded) 예치금으로 돌려줬을 때(deposit). */
export async function resolveClaim(sellerId: string, claimId: string, mode: "refunded" | "deposit") {
  await withSeller(sellerId, async (tx) => {
    const [c] = await tx`
      update supplier_claims set status = 'refunded', resolved_at = now() where id = ${claimId} and status = 'open' returning *`;
    if (!c) throw new Error("이미 정리된 환급이에요");
    if (mode === "deposit") await tx`
      insert into supplier_deposits (seller_id, supplier_id, amount_krw, memo) values (${sellerId}, ${c.supplier_id}, ${c.amount_krw}, '취소 환급')`;
  });
}

export const listClaims = (sellerId: string, supplierId: string) =>
  withSeller(sellerId, (tx) => tx`
    select c.*, o.goods_name, o.temu_order_sn from supplier_claims c
    join purchase_orders po on po.id = c.po_id join orders o on o.id = po.order_id
    where c.supplier_id = ${supplierId} and c.status = 'open' order by c.created_at`);

/** 공급사 링크에 "보내지 마세요"로 보여 줄 최근 취소 발주. */
export const recentCanceled = (sellerId: string, supplierId: string) =>
  withSeller(sellerId, (tx) => tx`
    select po.id, o.goods_name, o.temu_order_sn, o.spec, o.quantity from purchase_orders po join orders o on o.id = po.order_id
    where po.supplier_id = ${supplierId} and po.status = 'canceled' and po.sent_at > now() - interval '14 days' order by po.sent_at desc`);

export const listPayouts = (sellerId: string, supplierId: string) =>
  withSeller(sellerId, (tx) => tx`select * from payouts where supplier_id = ${supplierId} order by paid_at desc limit 50`);

/** 주문 수집을 켠 모든 셀러를 돈다(정기 실행용). */
export async function syncAllSellers() {
  const sellers = await sql`
    select distinct s.id, s.plan from sellers s join store_connections c on c.seller_id = s.id
    where not c.test_mode and s.plan in ('standard', 'pro')
      and (s.plan_until is null or s.plan_until > now())`;
  const result: Record<string, number | string> = {};
  for (const s of sellers) {
    try { result[s.id] = await syncOrders(s.id, s.plan); } catch (e) { result[s.id] = (e as Error).message; }
  }
  return result;
}
