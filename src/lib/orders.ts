import { sql, withSeller, type Tx } from "./db";
import { decrypt, encrypt } from "./crypto";
import { maskRecipient } from "./mask";
import { sendMail } from "./mailer";
import { hasFeature, type PlanId } from "./plans";
import { linkUrl } from "./suppliers";
import { appCreds, confirmShipment, fetchRecipient, fetchUnshippedOrders, type Recipient, type TemuCreds } from "./temu";

export type OrderRow = {
  id: string; temu_parent_order_sn: string; temu_order_sn: string; goods_name: string; spec: string; quantity: number;
  recipient_masked: string; status: "new" | "ordered" | "manual" | "canceled"; is_test: boolean; ordered_at: Date;
  product_id: string | null; supplier_id: string | null; supplier_name: string | null;
  po_id: string | null; po_status: "sent" | "shipped" | "pushed" | "push_failed" | "canceled" | null;
  carrier: string | null; tracking_number: string | null; push_error: string | null; cost_krw: number | null;
};

export const CARRIERS = ["CJ대한통운", "한진택배", "롯데택배", "우체국택배", "로젠택배", "경동택배", "대신택배", "일양로지스", "합동택배", "CU편의점택배", "GS Postbox"];

export const listOrders = (sellerId: string) =>
  withSeller(sellerId, (tx) => tx<OrderRow[]>`
    select o.*, coalesce(po.supplier_id, p.supplier_id) as supplier_id, s.name as supplier_name,
      po.id as po_id, po.status as po_status, po.carrier, po.tracking_number, po.push_error, po.cost_krw
    from orders o
    left join purchase_orders po on po.order_id = o.id
    left join products p on p.id = o.product_id
    left join suppliers s on s.id = coalesce(po.supplier_id, p.supplier_id)
    order by o.ordered_at desc limit 300`);

async function temuCredsFor(tx: Tx, sellerId: string): Promise<TemuCreds | null> {
  const [c] = await tx`select * from store_connections where seller_id = ${sellerId} and platform = 'temu'`;
  return c && !c.test_mode && c.access_token_enc ? appCreds(decrypt(c.access_token_enc)) : null;
}

async function insertOrder(tx: Tx, sellerId: string, o: {
  parentOrderSn: string; orderSn: string; goodsId: string | null; skuId: string | null; productId: string | null;
  goodsName: string; spec: string; quantity: number; recipient: Recipient; isTest: boolean; orderedAt?: Date;
}) {
  const r = await tx`
    insert into orders (seller_id, temu_parent_order_sn, temu_order_sn, temu_goods_id, temu_sku_id, product_id,
      goods_name, spec, quantity, recipient_enc, recipient_masked, is_test, ordered_at)
    values (${sellerId}, ${o.parentOrderSn}, ${o.orderSn}, ${o.goodsId}, ${o.skuId},
      coalesce(${o.productId}::uuid, (select id from products where temu_goods_id = ${o.goodsId} limit 1)),
      ${o.goodsName}, ${o.spec}, ${o.quantity}, ${encrypt(JSON.stringify(o.recipient))}, ${maskRecipient(o.recipient)},
      ${o.isTest}, ${o.orderedAt ?? new Date()})
    on conflict (seller_id, temu_order_sn) do nothing`;
  return r.count;
}

/** 테무에서 미발송 주문을 가져온다. 이미 있는 주문번호는 건너뛴다. 연결 전(테스트 모드)이면 0. */
export async function syncOrders(sellerId: string, plan: PlanId): Promise<number> {
  if (!hasFeature(plan, "orderSync")) throw new Error("주문 수집은 스탠다드 요금제부터 쓸 수 있어요");
  const creds = await withSeller(sellerId, (tx) => temuCredsFor(tx, sellerId));
  if (!creds) return 0;
  const lines = await fetchUnshippedOrders(creds, new Date(Date.now() - 14 * 864e5));
  const known = new Set((await withSeller(sellerId, (tx) => tx`select temu_order_sn from orders`)).map((r) => r.temu_order_sn));
  const recipients = new Map<string, Recipient>();
  let added = 0;
  for (const l of lines.filter((l) => !known.has(l.orderSn))) {
    if (!recipients.has(l.parentOrderSn)) recipients.set(l.parentOrderSn, await fetchRecipient(creds, l.parentOrderSn));
    added += await withSeller(sellerId, (tx) => insertOrder(tx, sellerId, {
      ...l, productId: null, recipient: recipients.get(l.parentOrderSn)!, isTest: false,
    }));
  }
  return added;
}

/** 연결 전에도 흐름을 끝까지 볼 수 있게 가짜 주문을 만든다. 송장도 테무로 보내지 않는다. */
export async function createTestOrder(sellerId: string) {
  await withSeller(sellerId, async (tx) => {
    const [p] = await tx`select id, title, detail, temu_goods_id from products order by (supplier_id is null), created_at desc limit 1`;
    if (!p) throw new Error("상품을 먼저 하나 등록해 주세요");
    const n = Date.now().toString().slice(-8);
    await insertOrder(tx, sellerId, {
      parentOrderSn: `TEST-PO-${n}`, orderSn: `TEST-${n}`, goodsId: p.temu_goods_id, skuId: null, productId: p.id,
      goodsName: p.detail?.goodsName ?? p.title, spec: "기본", quantity: 1, isTest: true,
      recipient: { name: "김테스트", phone: "010-1234-5678", postCode: "06236", address: "서울 강남구 테헤란로 123 4층" },
    });
  });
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
  if (sent.length) await notifyEmailSuppliers(sellerId, sent).catch((e) => console.error("발주 메일 실패", e));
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

/** 송장을 테무 주문에 등록. 테스트 주문이거나 연결 전이면 실제 호출 없이 등록됨으로 표시한다. */
export async function pushTracking(sellerId: string, poId: string) {
  const job = await withSeller(sellerId, async (tx) => {
    const [x] = await tx`
      update purchase_orders po set push_error = null from orders o
      where po.id = ${poId} and o.id = po.order_id and po.status in ('shipped', 'push_failed')
      returning po.carrier, po.tracking_number, o.temu_parent_order_sn, o.temu_order_sn, o.temu_goods_id, o.temu_sku_id, o.quantity, o.is_test`;
    return x ? { x, creds: x.is_test ? null : await temuCredsFor(tx, sellerId) } : null;
  });
  if (!job) throw new Error("송장을 받은 발주만 테무에 등록할 수 있어요");
  const { x, creds } = job;
  try {
    if (creds) await confirmShipment(creds, {
      parentOrderSn: x.temu_parent_order_sn, orderSn: x.temu_order_sn, goodsId: x.temu_goods_id, skuId: x.temu_sku_id,
      quantity: x.quantity, carrier: x.carrier, trackingNumber: x.tracking_number,
    });
    await withSeller(sellerId, (tx) => tx`update purchase_orders set status = 'pushed', pushed_at = now() where id = ${poId}`);
  } catch (e) {
    await withSeller(sellerId, (tx) => tx`
      update purchase_orders set status = 'push_failed', push_error = ${(e as Error).message.slice(0, 500)} where id = ${poId}`);
    throw e;
  }
}

/** 송장을 받은 발주 중 아직 지급 안 한 금액을 지급 완료로 묶는다. */
export async function markPaid(sellerId: string, supplierId: string, memo: string) {
  return withSeller(sellerId, async (tx) => {
    const due = await tx`
      select id, cost_krw from purchase_orders
      where supplier_id = ${supplierId} and status in ('shipped', 'pushed', 'push_failed') and payout_id is null for update`;
    const amount = due.reduce((s, r) => s + r.cost_krw, 0);
    if (!due.length) throw new Error("지급할 발주가 없어요");
    const [p] = await tx`
      insert into payouts (seller_id, supplier_id, amount_krw, memo) values (${sellerId}, ${supplierId}, ${amount}, ${memo}) returning id`;
    await tx`update purchase_orders set payout_id = ${p.id} where id = any(${due.map((r) => r.id)}::uuid[])`;
    return amount;
  });
}

export const listPayouts = (sellerId: string, supplierId: string) =>
  withSeller(sellerId, (tx) => tx`select * from payouts where supplier_id = ${supplierId} order by paid_at desc limit 50`);

/** 주문 수집을 켠 모든 셀러를 돈다(정기 실행용). */
export async function syncAllSellers() {
  const sellers = await sql`
    select s.id, s.plan from sellers s join store_connections c on c.seller_id = s.id
    where c.platform = 'temu' and not c.test_mode and s.plan in ('standard', 'pro')`;
  const result: Record<string, number | string> = {};
  for (const s of sellers) {
    try { result[s.id] = await syncOrders(s.id, s.plan); } catch (e) { result[s.id] = (e as Error).message; }
  }
  return result;
}
