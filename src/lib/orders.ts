import { sql, withSeller, type Tx } from "./db";
import { decrypt, encrypt } from "./crypto";
import { maskRecipient } from "./mask";
import { sendMail } from "./mailer";
import { hasFeature, type PlanId } from "./plans";
import { linkUrl } from "./suppliers";
import type { Recipient } from "./temu";
import { PLATFORMS as PLATFORM_NAMES, cafe24Token, credsOf, market, type MarketCreds, type MarketOrderLine, type Platform } from "./markets";
import { playautoMall } from "./markets-more";
import { automationOf, autoOrderCandidates, autoPay } from "./automation";
import { dueSlot, isDayOff } from "./schedule";
import { CARRIERS } from "./carriers";
import { DELAY_REASONS, krPhone, kstDate, kstIso } from "./market-base";
import { sendDigest } from "./digest";
import { syncMalls } from "./wholesale";
import { pullReplies, replyAddress } from "./mail-replies";
import { alimtalkReady, sendAlimtalk, type Notice } from "./alimtalk";
import { DEFAULT_TEMPLATE, buildSheet, normPhone, pickTracking, pickTrackingText, readBook, templateFrom, toTsv, type SheetRow, type Template, type TrackingLine } from "./order-sheet";
export { CARRIERS };

export type OrderRow = {
  id: string; temu_parent_order_sn: string; temu_order_sn: string; goods_name: string; spec: string; quantity: number;
  recipient_masked: string; status: "new" | "ordered" | "manual" | "canceled"; is_test: boolean; ordered_at: Date;
  product_id: string | null; supplier_id: string | null; supplier_name: string | null;
  po_id: string | null; po_status: "sent" | "shipped" | "pushed" | "push_failed" | "canceled" | null;
  carrier: string | null; tracking_number: string | null; push_error: string | null; cost_krw: number | null;
  pay_hold_reason: string | null; payout_id: string | null; cancel_reason: string | null; ship_by: Date;
  platform: Platform; temu_goods_id: string | null; market_ref: Record<string, any>;
  claim_kind: ClaimKind | null; claim_note: string; claim_at: Date | null; claim_done_at: Date | null; delay_reason: string | null;
};
export type ClaimKind = "cancel" | "return" | "exchange";
export const CLAIMS: Record<ClaimKind, string> = { cancel: "취소", return: "반품", exchange: "교환" };
const claimOpen = (tx: Tx) => tx`(o.claim_at is not null and o.claim_done_at is null)`;

/** 화면에 쓸 판매처 이름. 엑셀로 넣은 주문은 셀러가 적은 이름, 플레이오토 주문은 원래 쇼핑몰 이름. */
export const marketName = (o: Pick<OrderRow, "platform" | "market_ref">) => o.market_ref.mall ?? PLATFORM_NAMES[o.platform];

/** 판매처 발송 기한. 아직 공급사가 안 보낸 주문만: 지났으면 late, 24시간 안이면 soon. */
export function shipUrgency(o: Pick<OrderRow, "status" | "po_status" | "ship_by">, now = Date.now()): "late" | "soon" | null {
  const open = o.status === "new" || (o.status === "ordered" && o.po_status === "sent");
  if (!open) return null;
  const left = new Date(o.ship_by).getTime() - now;
  return left < 0 ? "late" : left < 864e5 ? "soon" : null;
}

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
    where o.id in (select id from orders order by ordered_at desc limit 300) -- 끝나지 않은 주문은 오래돼도 모두 보인다
      or o.status = 'new' or po.status in ('sent', 'shipped', 'push_failed') or ${claimOpen(tx)}
    order by o.ordered_at desc`);

type ConnRow = { platform: MarketCreds["platform"]; test_mode: boolean; access_token_enc: string | null; creds_enc: string | null };

/** 실제로 연결된(테스트 모드 아닌) 판매처들. */
async function liveMarkets(sellerId: string): Promise<MarketCreds[]> {
  const rows = await withSeller(sellerId, (tx) => tx<ConnRow[]>`select platform, test_mode, access_token_enc, creds_enc from store_connections`);
  return rows.map((c) => {
    const creds = c.creds_enc ? JSON.parse(decrypt(c.creds_enc)) : null;
    return credsOf({
      platform: c.platform, test_mode: c.test_mode, access_token: c.access_token_enc ? decrypt(c.access_token_enc) : null,
      creds: c.platform === "cafe24" && creds?.refreshToken ? { ...creds, token: () => cafe24Token(sellerId) } : c.platform === "cafe24" ? null : creds,
    });
  }).filter((m): m is MarketCreds => !!m);
}

/** 주문을 넣는다. 상품은 직접 준 것 → 테무 상품번호 → 셀러가 이어 둔 판매처 상품번호 순으로 찾는다. */
export async function insertOrder(tx: Tx, sellerId: string, platform: Platform, o: Omit<MarketOrderLine, "shipBy" | "ref" | "orderedAt"> & {
  productId: string | null; isTest: boolean; orderedAt?: Date; shipBy?: Date | null; ref?: MarketOrderLine["ref"];
}) {
  const r = await tx`
    insert into orders (seller_id, platform, temu_parent_order_sn, temu_order_sn, temu_goods_id, temu_sku_id, product_id,
      goods_name, spec, quantity, recipient_enc, recipient_masked, is_test, ordered_at, ship_by, market_ref, sale_krw, fee_krw)
    values (${sellerId}, ${platform}, ${o.parentOrderSn}, ${o.orderSn}, ${o.goodsId}, ${o.skuId},
      coalesce(${o.productId}::uuid,
        (select id from products where ${platform} = 'temu' and temu_goods_id = ${o.goodsId} limit 1),
        (select product_id from product_links where platform = ${platform} and market_goods_id = ${o.goodsId})),
      ${o.goodsName}, ${o.spec}, ${o.quantity}, ${encrypt(JSON.stringify(o.recipient))}, ${maskRecipient(o.recipient)},
      ${o.isTest}, ${o.orderedAt ?? new Date()}, ${o.shipBy ?? null}, ${tx.json(o.ref ?? {})}, ${o.saleKrw ?? null}, ${o.feeKrw ?? null})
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
  const markets = await liveMarkets(sellerId);
  let added = 0;
  const errors: string[] = [];
  for (const m of markets) {
    const since = await pullSince(sellerId, m.platform), problems: string[] = [];
    // 한 단계가 막혀도 나머지는 한다. 주문 수집이 안 되는 동안에도 취소는 반영돼야 공급처가 헛걸음하지 않는다.
    const step = async (fn: () => Promise<unknown>) => { try { await fn(); return true; } catch (e) { problems.push((e as Error).message); return false; } };
    const pulled = await step(async () => {
      const r = await pullOrders(sellerId, m, markets.map((x) => x.platform), since);
      added += r.added;
      if (r.warn) problems.push(r.warn);
    });
    await step(() => syncCancellations(sellerId, m));
    await step(() => syncClaims(sellerId, m, since));
    await step(() => retryPushes(sellerId, m.platform));
    const msg = [...new Set(problems)].join(" / ").slice(0, 300) || null;
    if (!pulled) errors.push(problems[0].slice(0, 300));
    await withSeller(sellerId, (tx) => tx`
      update store_connections set last_sync_at = case when ${pulled} then now() else last_sync_at end, last_sync_error = ${msg} where platform = ${m.platform}`);
  }
  await runAutoOrder(sellerId, plan); // 새 주문이 없어도 돌린다. 요청이 풀렸거나 앞 실행이 끊겨 남은 주문이 있을 수 있다
  if (errors.length && errors.length === markets.length) throw new Error(errors.join(" / "));
  return added;
}

/** 어디부터 다시 볼지. 보통 3일, 수집이 오래 멈췄으면 마지막 성공 하루 전부터. 11번가는 한 번에 7일까지만 볼 수 있다. */
async function pullSince(sellerId: string, platform: Platform) {
  const [c] = await withSeller(sellerId, (tx) => tx`select last_sync_at from store_connections where platform = ${platform}`);
  const gap = c?.last_sync_at ? (Date.now() - +c.last_sync_at) / 864e5 + 1 : 0, min = platform === "temu" || platform === "playauto" ? 14 : 3;
  return new Date(Date.now() - Math.min(Math.max(min, gap), platform === "elevenst" ? 6 : 28) * 864e5);
}

async function pullOrders(sellerId: string, m: MarketCreds, live: Platform[], since: Date) {
  const viaPlayauto = m.platform === "playauto";
  const known = new Map((await withSeller(sellerId, (tx) => tx`
    select temu_order_sn as sn, quantity from orders where platform = ${m.platform} and ordered_at > now() - interval '60 days'`)).map((r) => [r.sn as string, r.quantity as number]));
  const lines = (await market.fetchNew(m, since, known))
    .filter((l) => !viaPlayauto || !live.includes(playautoMall(String(l.ref.mall))!));
  // 같은 주문이 플레이오토와 직접 연결(또는 엑셀) 양쪽으로 들어와 두 번 발주되는 것을 막는다.
  const seen = new Set((lines.length ? await withSeller(sellerId, (tx) => tx`
    select distinct temu_parent_order_sn as sn from orders
    where (platform = 'playauto') <> ${viaPlayauto} and temu_parent_order_sn = any(${lines.map((l) => l.parentOrderSn)}::text[])`) : []).map((r) => r.sn));
  let added = 0, noAddress = 0;
  for (const l of lines) {
    const had = known.get(l.orderSn);
    if (had != null) { if (l.quantity < had) await shrinkOrder(sellerId, m.platform, l.orderSn, l.quantity); continue; }
    if (seen.has(l.parentOrderSn)) continue;
    // 주소가 아직 안 온 주문을 받아 두면 빈 주소로 발주된다. 다음 수집 때 다시 보고, 한 시간이 넘으면 알린다.
    if (!l.recipient.address) { if (Date.now() - +l.orderedAt > 36e5) noAddress++; continue; }
    const recipient = { ...l.recipient, phone: krPhone(l.recipient.phone) };
    added += await withSeller(sellerId, (tx) => insertOrder(tx, sellerId, m.platform, { ...l, recipient, productId: null, isTest: false }));
  }
  return { added, warn: noAddress ? `${PLATFORM_NAMES[m.platform]}에서 받는 분 주소가 안 오는 주문이 ${noAddress}건 있어요. 판매처에서 확인해 주세요` : null };
}

/** 고객이 일부만 취소해 수량이 줄었다. 아직 안 넘긴 발주는 고치고, 이미 넘긴 발주는 공급처에 알린다. */
async function shrinkOrder(sellerId: string, platform: Platform, orderSn: string, qty: number) {
  const told = await withSeller(sellerId, async (tx) => {
    const [o] = await tx`select id, quantity, goods_name from orders where platform = ${platform} and temu_order_sn = ${orderSn} and status <> 'canceled' and quantity > ${qty} for update`;
    if (!o) return;
    const [po] = await tx`select id, status, sheet_sent_at, payout_id from purchase_orders where order_id = ${o.id} for update`;
    // 취소가 끝나 수량이 정해졌으니 열려 있던 취소 요청도 닫고 나머지를 진행한다.
    await tx`
      update orders set quantity = ${qty}, sale_krw = round(sale_krw::numeric * ${qty} / quantity), fee_krw = round(fee_krw::numeric * ${qty} / quantity),
        claim_at = case when claim_kind = 'cancel' and claim_done_at is null then null else claim_at end where id = ${o.id}`;
    if (po?.status !== "sent") return;
    if (!po.sheet_sent_at && !po.payout_id) await tx`update purchase_orders set cost_krw = round((cost_krw - ship_krw)::numeric * ${qty} / ${o.quantity}) + ship_krw where id = ${po.id}`;
    else return { id: po.id as string, msg: `${orderSn} ${o.goods_name}: 수량이 ${o.quantity}개에서 ${qty}개로 줄었어요` };
  });
  if (told) await tellSupplier(sellerId, told.id, told.msg);
}

/**
 * 이미 넘긴 발주가 바뀌었다고 공급처에 알린다. 메일 주소가 있으면 메일로 보내고, 없거나 못 보냈거나 도매몰이면
 * 셀러가 직접 알리도록 주문 화면과 할 일 메일에 띄운다.
 */
async function tellSupplier(sellerId: string, poId: string, msg: string) {
  const [s] = await withSeller(sellerId, (tx) => tx`
    select s.name, s.contact_email, po.mall_order_no, po.mall_sending_at from purchase_orders po join suppliers s on s.id = po.supplier_id where po.id = ${poId}`);
  const mall = s.mall_order_no || s.mall_sending_at;
  let sent = false;
  if (s.contact_email && !mall) {
    const seller = await sellerOf(sellerId);
    sent = await sendMail({
      to: s.contact_email, replyTo: seller.email, subject: `[셀러픽] ${seller.name} 발주 변경 (${today()})`,
      text: `${s.name} 담당자님, 보내 드린 발주가 바뀌었어요.\n\n${msg}\n\n이미 보내셨다면 이 메일에 답장해 주세요.`,
    }).catch((e) => { console.error("발주 변경 메일 실패", (e as Error).message); return false; });
  }
  if (!sent) await withSeller(sellerId, (tx) => tx`
    update purchase_orders set alert = ${mall ? `${msg}. 도매몰${s.mall_order_no ? ` 주문 ${s.mall_order_no}` : ""}도 바꿔 주세요` : msg} where id = ${poId}`);
}

export const listAlerts = (sellerId: string) => withSeller(sellerId, (tx) => tx<{ id: string; alert: string; supplier: string }[]>`
  select po.id, po.alert, s.name as supplier from purchase_orders po join suppliers s on s.id = po.supplier_id where po.alert is not null order by po.sent_at`);
export const clearAlert = (sellerId: string, poId: string) => withSeller(sellerId, (tx) => tx`update purchase_orders set alert = null where id = ${poId}`);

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

/**
 * 승인 단계 없이 공급처가 정해진 새 주문은 바로 발주로 넘긴다. 셀러는 공급처별 발주서만 받아 보내면 된다.
 * 자동 발주(믿고 맡기기) 공급처가 메일 공급처면 발주서 메일까지 보낸다.
 */
export async function runAutoOrder(sellerId: string, plan: PlanId) {
  const auto = await autoOrderCandidates(sellerId, plan);
  let sent = auto.length ? (await approveOrders(sellerId, plan, auto)).sent : 0;
  if (!hasFeature(plan, "approvalOrder")) return sent;
  const rest = await withSeller(sellerId, (tx) => tx`
    select o.id from orders o join products p on p.id = o.product_id where o.status = 'new' and p.supplier_id is not null and not ${claimOpen(tx)}`);
  if (rest.length) sent += (await approveOrders(sellerId, plan, rest.map((r) => r.id as string))).sent;
  await mailAuto(sellerId, plan);
  return sent;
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
        select o.id, o.goods_name, o.platform, o.temu_parent_order_sn as parent, p.supplier_id, coalesce(p.cost_krw, 0) * o.quantity as cost, coalesce(s.ship_fee_krw, 0) as ship
        from orders o left join products p on p.id = o.product_id left join suppliers s on s.id = p.supplier_id
        where o.id = ${id} and o.status = 'new' and not ${claimOpen(tx)} for update of o`;
      if (!o) continue;
      if (!o.supplier_id) { skipped.push(o.goods_name); continue; }
      // 배송비는 고객 주문 하나(같은 공급처)에 한 번만. 겹쳐 들어와도 두 번 붙지 않게 줄을 세운다.
      if (o.ship) await tx`select pg_advisory_xact_lock(hashtext(${`ship:${sellerId}:${o.supplier_id}:${o.parent}`}))`;
      const ship = o.ship && !(await sameParcel(tx, o.supplier_id, o.platform, o.parent, o.id)).length ? o.ship : 0;
      const r = await tx`
        insert into purchase_orders (seller_id, supplier_id, order_id, cost_krw, ship_krw)
        values (${sellerId}, ${o.supplier_id}, ${o.id}, ${o.cost + ship}, ${ship}) on conflict (order_id) do nothing`;
      await tx`update orders set status = 'ordered' where id = ${o.id}`;
      if (r.count) sent.push(o.id);
    }
  });
  if (sent.length) await autoPay(sellerId, plan, sent);
  return { sent: sent.length, skipped };
}

/** 같은 고객 주문에서 같은 공급처로 간 다른 발주(합포장). */
const sameParcel = (tx: Tx, supplierId: string, platform: string, parent: string, notOrder: string) => tx`
  select po.id, po.payout_id from purchase_orders po join orders o on o.id = po.order_id
  where po.supplier_id = ${supplierId} and o.platform = ${platform} and o.temu_parent_order_sn = ${parent} and o.id <> ${notOrder} and po.status <> 'canceled'
  order by po.payout_id nulls first`;

const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });

// sellers 표는 앱 권한(RLS 역할) 밖이라 셀러 id 로 이름만 따로 읽는다.
const sellerOf = async (sellerId: string) => (await sql<{ name: string; email: string }[]>`select name, email from sellers where id = ${sellerId}`)[0];

/** 공급처 양식(없으면 기본 양식). 보내는 분이 비어 있으면 셀러 이름을 쓴다. */
async function templateOf(sellerId: string, supplierId: string) {
  const [sup] = await withSeller(sellerId, (tx) => tx`select name, sheet_template from suppliers where id = ${supplierId}`);
  if (!sup) throw new Error("없는 공급처예요");
  return { name: sup.name as string, sellerName: (await sellerOf(sellerId)).name, t: (sup.sheet_template ?? DEFAULT_TEMPLATE) as Template };
}

/** 발주서에 담을 발주: onlyNew 면 아직 안 보낸 것만(같은 주문을 두 번 보내 중복 발송되는 걸 막는다). 담은 발주는 보낸 것으로 표시한다. */
async function sheetRows(sellerId: string, supplierId: string, opts: { poIds?: string[]; onlyNew?: boolean }, sender: { name: string; phone: string }) {
  let rows = (await openPurchaseOrders(sellerId, supplierId, opts.poIds))
    .filter((r) => r.status === "sent" && !r.claim_open && (!opts.onlyNew || !r.sheet_sent_at));
  const fresh = rows.filter((r) => !r.sheet_sent_at).map((r) => r.id);
  // 버튼과 정기 실행이 겹쳐도 새 발주는 먼저 찍은 한쪽에만 담긴다.
  const newIds = fresh.length ? (await withSeller(sellerId, (tx) => tx`
    update purchase_orders set sheet_sent_at = now() where id = any(${fresh}::uuid[]) and status = 'sent' and sheet_sent_at is null returning id`)).map((r) => r.id as string) : [];
  if (opts.onlyNew) rows = rows.filter((r) => newIds.includes(r.id));
  return { newIds, rows: rows.map((r): SheetRow => ({
    orderNo: r.temu_order_sn, orderDate: new Date(r.ordered_at).toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" }),
    code: r.supplier_code, goods: r.goods_name, option: r.spec, qty: r.quantity, cost: r.cost_krw - r.ship_krw,
    name: r.recipient.name, phone: r.recipient.phone, zip: r.recipient.postCode, addr: r.recipient.address, memo: r.recipient.memo,
    sender: sender.name, senderPhone: sender.phone,
  })) };
}

/**
 * 공급처에게 넘길 발주서 파일. 공급처가 양식을 올려 뒀으면 그 칸·순서·형식(xlsx·xls·csv)대로 만든다.
 * 여기서만 고객 정보를 푼다.
 */
export async function purchaseSheet(sellerId: string, supplierId: string, opts: { poIds?: string[]; onlyNew?: boolean } = {}) {
  const { name, sellerName, t } = await templateOf(sellerId, supplierId);
  const { rows, newIds } = await sheetRows(sellerId, supplierId, opts, { name: t.sender || sellerName, phone: t.senderPhone ?? "" });
  const file = await buildSheet(t, rows, `${name} 발주서`);
  return { count: rows.length, newIds, ...file, filename: `${name}-발주서-${today()}-${rows.length}건.${file.ext}` };
}

/** 클립보드에 넣을 표(탭으로 나눈 글). 엑셀·구글 시트·메신저에 붙여 넣는다. 복사한 발주도 보낸 것으로 표시한다. */
export async function sheetText(sellerId: string, supplierId: string, onlyNew: boolean) {
  const { sellerName, t } = await templateOf(sellerId, supplierId);
  const { rows } = await sheetRows(sellerId, supplierId, { onlyNew }, { name: t.sender || sellerName, phone: t.senderPhone ?? "" });
  return { count: rows.length, text: toTsv(t, rows) };
}

type OpenPoRow = {
  id: string; status: "sent" | "shipped" | "push_failed"; carrier: string | null; tracking_number: string | null; cost_krw: number; ship_krw: number; claim_open: boolean; supplier_code: string;
  temu_order_sn: string; goods_name: string; spec: string; quantity: number; recipient_enc: string; is_test: boolean; mall_order_no: string | null; mall_sending_at: Date | null; mall_note: string | null; mall_options: Record<string, string> | null; sent_at: Date; sheet_sent_at: Date | null; ordered_at: Date;
};

export async function openPurchaseOrders(sellerId: string, supplierId?: string, onlyPoIds?: string[]) {
  const rows = await withSeller(sellerId, (tx) => tx<OpenPoRow[]>`
    select po.id, po.status, po.carrier, po.tracking_number, po.cost_krw, po.ship_krw, ${claimOpen(tx)} as claim_open, po.sheet_sent_at, po.mall_order_no, po.mall_sending_at, po.mall_note, coalesce(p.supplier_code, '') as supplier_code, p.mall_options,
      o.temu_order_sn, o.goods_name, o.spec, o.quantity, o.recipient_enc, o.is_test, o.ordered_at, po.sent_at
    from purchase_orders po join orders o on o.id = po.order_id left join products p on p.id = o.product_id
    where po.status in ('sent', 'shipped', 'push_failed')
      and (${supplierId ?? null}::uuid is null or po.supplier_id = ${supplierId ?? null}::uuid)
      and (${onlyPoIds ?? null}::uuid[] is null or po.id = any(${onlyPoIds ?? null}::uuid[]))
    order by po.sent_at`);
  return rows.map(({ recipient_enc, ...r }) => ({ ...r, recipient: JSON.parse(decrypt(recipient_enc)) as Recipient }));
}

/** 주문 하나의 받는 분 정보(가리지 않은 값). 셀러가 도매몰 주문 칸에 하나씩 복사해 넣을 때 쓴다. */
export async function orderInfo(sellerId: string, orderId: string) {
  const [o] = await withSeller(sellerId, (tx) => tx`
    select o.temu_order_sn, o.goods_name, o.spec, o.quantity, o.recipient_enc, coalesce(p.supplier_code, '') as supplier_code
    from orders o left join products p on p.id = o.product_id where o.id = ${orderId}`);
  if (!o) return null;
  const r = JSON.parse(decrypt(o.recipient_enc)) as Recipient;
  return { 받는분: r.name, 연락처: r.phone, 우편번호: r.postCode, 주소: r.address, 배송메시지: r.memo ?? "", 상품명: o.goods_name, 옵션: o.spec, 수량: String(o.quantity), 상품코드: o.supplier_code, 주문번호: o.temu_order_sn };
}

export type SheetGroup = { id: string; name: string; contact_email: string | null; contact_phone: string | null; fresh: number; waiting: number; custom: boolean };

/** 주문 화면의 공급처별 발주서 묶음: 새로 보낼 발주 수와 송장을 기다리는 발주 수. */
export const sheetGroups = (sellerId: string) =>
  withSeller(sellerId, (tx) => tx<SheetGroup[]>`
    select s.id, s.name, s.contact_email, s.contact_phone, s.sheet_template is not null as custom,
      count(po.id) filter (where po.sheet_sent_at is null)::int as fresh,
      count(po.id) filter (where po.sheet_sent_at is not null)::int as waiting
    from suppliers s join purchase_orders po on po.supplier_id = s.id and po.status = 'sent'
    group by s.id order by fresh desc, s.name`);

/** 발주서를 공급처 메일로 보낸다. 새 발주가 없으면 송장 대기 중인 발주 전체를 다시 보낸다. */
export async function mailSheet(sellerId: string, supplierId: string, poIds?: string[]) {
  const [g] = await withSeller(sellerId, (tx) => tx`select id, name, contact_email, link_token_enc, link_token_hash from suppliers where id = ${supplierId}`);
  if (!g) throw new Error("없는 공급처예요");
  const seller = await sellerOf(sellerId);
  if (!g.contact_email) throw new Error("공급처 메일 주소가 없어요. 공급처 화면에서 넣어 주세요");
  if (!process.env.SMTP_URL) throw new Error("메일 보내기가 아직 설정되지 않았어요. 엑셀 받기로 보내 주세요");
  let sheet = await purchaseSheet(sellerId, supplierId, { poIds, onlyNew: true });
  if (!sheet.count && !poIds) {
    const [last] = await withSeller(sellerId, (tx) => tx`select 1 from purchase_orders where supplier_id = ${supplierId} and status = 'sent' and sheet_sent_at > now() - interval '1 minute'`);
    if (last) throw new Error("방금 보냈어요. 다시 보내려면 잠시 뒤에 눌러 주세요"); // 버튼을 두 번 눌러 같은 발주서가 두 번 가는 것을 막는다
    sheet = await purchaseSheet(sellerId, supplierId);
  }
  if (!sheet.count) throw new Error("보낼 발주가 없어요");
  try { await sendMail({
    to: g.contact_email, replyTo: replyAddress(g as { id: string; link_token_hash: string }) ?? seller.email, // 답장한 송장 파일은 자동으로 읽는다. 답장 메일함이 없으면 셀러가 받는다
    subject: `[셀러픽] ${seller.name} 발주서 ${sheet.count}건 (${today()})`,
    text: `${g.name} 담당자님, 발주서 ${sheet.count}건을 보내 드려요.\n\n송장은 둘 중 편한 방법으로 알려 주세요.\n1) 첨부한 파일의 택배사·송장번호 칸을 채워 이 메일에 답장\n2) 아래 링크에서 바로 입력\n${linkUrl(g as { link_token_enc: string | null }) ?? ""}`,
    attachments: [{ filename: sheet.filename, content: sheet.data }],
  }); } catch (e) {
    // 메일이 안 나갔으면 '보냄' 표시를 되돌린다. 그대로 두면 발주가 빠진 채 묻힌다.
    await withSeller(sellerId, (tx) => tx`update purchase_orders set sheet_sent_at = null where id = any(${sheet.newIds}::uuid[]) and status = 'sent'`);
    console.error("발주 메일 실패", (e as Error).message);
    throw new Error("발주서 메일을 보내지 못했어요. 메일 주소를 확인하고 다시 보내 주세요");
  }
  return sheet.count;
}

/** 공급처 양식을 저장한다. null 이면 기본 양식으로 되돌린다. */
export async function setSheetTemplate(sellerId: string, supplierId: string, t: Template | null) {
  if (t && !t.columns.some((c) => c.f === "addr")) throw new Error("주소 칸이 없는 양식이에요. 칸을 확인해 주세요");
  await withSeller(sellerId, (tx) => tx`update suppliers set sheet_template = ${t ? tx.json(t as any) : null} where id = ${supplierId}`);
}

export const getSheetTemplate = async (sellerId: string, supplierId: string) => {
  const [r] = await withSeller(sellerId, (tx) => tx`select sheet_template from suppliers where id = ${supplierId}`);
  return (r?.sheet_template ?? null) as Template | null;
};

/** 공급처 양식 파일(어떤 형식이든)을 읽어 양식을 만든다. 보내는 분은 지금 값을 지킨다. */
export async function templateFromFile(sellerId: string, supplierId: string, buf: Buffer, filename: string, password = "") {
  const t = templateFrom(await readBook(buf, filename, password));
  const old = await getSheetTemplate(sellerId, supplierId);
  return { ...t, sender: old?.sender, senderPhone: old?.senderPhone };
}

export type TrackingProblem = { line: number; orderNo: string; reason: string };

/**
 * 공급처가 돌려준 송장 파일을 한 번에 넣는다. 주문번호로 발주를 찾고, 주문번호 칸이 없으면 받는분+연락처로 찾는다.
 * 넣자마자 판매처 등록까지 시도한다. supplierId 를 주면 그 공급처 발주만 고칠 수 있다(공급처 전용 링크에서 올릴 때).
 */
export async function applyTrackingFile(sellerId: string, buf: Buffer, filename: string, supplierId?: string, password = "") {
  const lines = pickTracking(await readBook(buf, filename, password));
  if (!lines.length) throw new Error("송장번호가 채워진 줄이 없어요");
  if (lines.length > 2000) throw new Error("한 번에 2,000줄까지 올릴 수 있어요");
  return applyTracking(sellerId, lines, supplierId);
}

/** 카톡·문자·메일에서 복사한 글의 송장을 넣는다. 지난 대화가 섞여 있어도 이미 쓴 송장번호는 다른 주문에 붙이지 않는다. */
export async function applyTrackingText(sellerId: string, text: string, supplierId?: string) {
  const open = await openPurchaseOrders(sellerId, supplierId);
  const lines = pickTrackingText(text, open.map((o) => ({ orderNo: o.temu_order_sn, name: o.recipient.name })));
  if (!lines.length) throw new Error("글에서 송장번호를 찾지 못했어요. 받는 분, 택배사, 송장번호가 있는지 확인해 주세요");
  const used = new Map((await withSeller(sellerId, (tx) => tx`
    select po.tracking_number as no, o.temu_order_sn as sn from purchase_orders po join orders o on o.id = po.order_id
    where po.tracking_number = any(${lines.map((l) => l.tracking)}::text[])`)).map((r) => [r.no as string, r.sn as string]));
  for (const l of lines) {
    if (used.has(l.tracking) && used.get(l.tracking) !== l.orderNo) l.bad = "이미 다른 주문에 쓴 송장번호예요";
    else if (!l.bad && !l.carrier) l.bad = "택배사가 안 적혀 있어요";
  }
  return applyTracking(sellerId, lines, supplierId);
}

async function applyTracking(sellerId: string, lines: TrackingLine[], supplierId?: string) {
  const pos = await withSeller(sellerId, (tx) => tx<{ id: string; temu_order_sn: string; status: string; tracking_number: string | null }[]>`
    select po.id, o.temu_order_sn, po.status, po.tracking_number from purchase_orders po join orders o on o.id = po.order_id
    where o.temu_order_sn = any(${lines.map((l) => l.orderNo).filter(Boolean)}::text[])
      and (${supplierId ?? null}::uuid is null or po.supplier_id = ${supplierId ?? null}::uuid)`);
  const byNo = new Map(pos.map((p) => [p.temu_order_sn, p]));
  // 주문번호 없이 받는분·연락처만 있는 파일(공급처 자체 양식)은 송장 대기 중인 발주에서 한 건만 맞을 때 넣는다.
  const byPerson = new Map<string, (typeof pos)[number][]>();
  if (lines.some((l) => !l.orderNo)) {
    for (const o of await openPurchaseOrders(sellerId, supplierId)) {
      const k = `${o.recipient.name.replace(/\s/g, "")}|${normPhone(o.recipient.phone)}`;
      byPerson.set(k, [...(byPerson.get(k) ?? []), { id: o.id, temu_order_sn: o.temu_order_sn, status: o.status, tracking_number: o.tracking_number }]);
    }
  }
  let done = 0, same = 0;
  const saved: string[] = [];
  const problems: TrackingProblem[] = [];
  for (const l of lines) {
    const label = l.orderNo || `${l.name} ${l.phone}`.trim();
    const fail = (reason: string) => problems.push({ line: l.line, orderNo: label, reason });
    if (l.bad) { fail(l.bad); continue; }
    let po = l.orderNo ? byNo.get(l.orderNo) : undefined;
    if (!l.orderNo) {
      const hits = byPerson.get(`${l.name.replace(/\s/g, "")}|${l.phone}`) ?? [];
      if (hits.length > 1) { fail("같은 받는분 주문이 여러 건이라 고를 수 없어요. 주문번호 칸을 넣어 주세요"); continue; }
      po = hits[0];
    }
    if (!po) { fail(l.orderNo ? "셀러픽에 없는 주문번호" : "받는분·연락처가 맞는 발주가 없음"); continue; }
    if (po.tracking_number === l.tracking) { same++; continue; }
    if (saved.includes(po.id)) { fail("이 주문에 송장이 두 개예요. 먼저 나온 송장만 넣었어요"); continue; }
    if (po.status === "pushed") { fail("이미 판매처에 다른 송장으로 등록됨"); continue; }
    if (!l.carrier) { fail(l.carrierRaw ? `모르는 택배사 '${l.carrierRaw}'` : "택배사 칸이 비어 있음"); continue; }
    try { await saveTracking(sellerId, po.id, l.carrier, l.tracking, supplierId); saved.push(po.id); po.tracking_number = l.tracking; done++; }
    catch (e) { fail((e as Error).message); }
  }
  // 송장을 모두 적은 뒤에 등록한다. 한 상자에 담은 묶음 주문을 같은 송장으로 한 번에 올리려면 짝을 알아야 한다.
  for (const id of saved) await pushTracking(sellerId, id).catch(() => {});
  return { done, same, problems };
}

/**
 * 공급처 휴대폰으로 발주 알림톡(전용 링크)을 보낸다. 링크에서 발주 전체가 보이니 새 발주를 보낸 것으로 표시한다.
 * 실패하면 표시를 되돌려 발주가 묻히지 않게 한다.
 */
export async function notifySupplier(sellerId: string, plan: PlanId, supplierId: string, poIds?: string[]) {
  if (!hasFeature(plan, "approvalOrder")) throw new Error("발주는 스탠다드 요금제부터 쓸 수 있어요");
  if (!alimtalkReady()) throw new Error("알림톡 보내기가 아직 설정되지 않았어요. 링크를 복사해 보내 주세요");
  const x = await withSeller(sellerId, async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${"notice:" + sellerId}))`;
    const [s] = await tx`select name, contact_phone, link_token_enc, notified_at from suppliers where id = ${supplierId}`;
    if (!s?.contact_phone) throw new Error("공급처 휴대폰 번호가 없어요. 공급처 화면에서 넣어 주세요");
    const [{ n }] = await tx`select count(*)::int as n from suppliers where notified_at > now() - interval '1 day'`;
    if (n >= 200) throw new Error("알림톡은 하루에 공급처 200곳까지 보낼 수 있어요"); // 발송비가 드는 버튼이라 막아 둔다
    if (!poIds && s.notified_at && Date.now() - +s.notified_at < 6e5) throw new Error("방금 보냈어요. 10분 뒤에 다시 보낼 수 있어요");
    const ids = (await tx`
      update purchase_orders po set sheet_sent_at = now() from orders o
      where o.id = po.order_id and po.supplier_id = ${supplierId} and po.status = 'sent' and po.sheet_sent_at is null and not ${claimOpen(tx)}
        and (${poIds ?? null}::uuid[] is null or po.id = any(${poIds ?? null}::uuid[])) returning po.id`).map((r) => r.id as string);
    const [{ open }] = await tx`select count(*)::int as open from purchase_orders where supplier_id = ${supplierId} and status = 'sent'`;
    if (poIds ? !ids.length : !open) return null;
    await tx`update suppliers set notified_at = now() where id = ${supplierId}`;
    return { ids, count: ids.length || open, name: s.name as string, phone: s.contact_phone as string, link: s.link_token_enc as string };
  });
  if (!x) { if (poIds) return 0; throw new Error("보낼 발주가 없어요"); }
  try { await sendNotice("order", sellerId, x); } catch (e) {
    await withSeller(sellerId, (tx) => tx`update purchase_orders set sheet_sent_at = null where id = any(${x.ids}::uuid[]) and status = 'sent'`);
    throw e;
  }
  return x.count;
}

const sendNotice = async (kind: Notice, sellerId: string, x: { count: number; name: string; phone: string; link: string }) =>
  sendAlimtalk(kind, x.phone, { "#{공급처}": x.name, "#{셀러}": (await sellerOf(sellerId)).name, "#{건수}": String(x.count), "#{토큰}": decrypt(x.link) });

/**
 * 정기 실행: 메일 대신 휴대폰을 적은 공급처(자동 발주 켬 + 믿고 맡김)에 새 발주를 알리고, 하루가 지나도 송장이 없으면 다시 알린다.
 * 주문마다 울리지 않게 발주 알림은 3시간에 한 번 모아서, 재촉은 쉬는 날을 빼고 하루 한 번 일주일까지만.
 */
export async function autoNotices(sellerId: string, plan: PlanId, now = new Date()) {
  const hour = Number(kstIso(now).slice(11, 13));
  if (!hasFeature(plan, "autoOrder") || hour < 8 || hour >= 20) return;
  const fresh = !alimtalkReady() ? [] : await withSeller(sellerId, (tx) => tx`
    select s.id, array_agg(po.id) as po_ids
    from purchase_orders po join orders o on o.id = po.order_id join suppliers s on s.id = po.supplier_id join automation_settings a on a.auto_order
    where po.status = 'sent' and po.sheet_sent_at is null and not o.is_test and not ${claimOpen(tx)}
      and s.trusted and s.contact_phone is not null and s.contact_email is null and s.mall_session_enc is null
      and (s.notified_at is null or s.notified_at < ${now}::timestamptz - interval '3 hours')
      and cardinality(coalesce(s.order_times, a.order_times, '{}')) = 0 -- 시각을 정한 공급처는 sendScheduled 가 보낸다
    group by s.id`);
  for (const f of fresh) await notifySupplier(sellerId, plan, f.id, f.po_ids).catch((e) => console.error("발주 알림톡 실패", (e as Error).message));

  if (!alimtalkReady("remind") || hour < 10 || hour >= 17 || isDayOff(now)) return;
  // 보내기 전에 때를 먼저 찍는다. 실패해도 다음 날 다시 알린다.
  const late = await withSeller(sellerId, (tx) => tx`
    with l as (
      select s.id, count(*)::int as n
      from purchase_orders po join orders o on o.id = po.order_id join suppliers s on s.id = po.supplier_id join automation_settings a on a.auto_order
      where po.status = 'sent' and not o.is_test and not ${claimOpen(tx)} and s.trusted and s.contact_phone is not null and s.mall_session_enc is null
        and po.sheet_sent_at < ${now}::timestamptz - interval '20 hours' and po.sheet_sent_at > ${now}::timestamptz - interval '7 days'
        and (s.reminded_at is null or s.reminded_at < ${now}::timestamptz - interval '20 hours')
      group by s.id)
    update suppliers s set reminded_at = ${now} from l where s.id = l.id and (s.reminded_at is null or s.reminded_at < ${now}::timestamptz - interval '20 hours')
    returning s.name, s.contact_phone as phone, s.link_token_enc as link, l.n as count`);
  for (const l of late) await sendNotice("remind", sellerId, l as unknown as Parameters<typeof sendNotice>[2]).catch((e) => console.error("송장 재촉 알림톡 실패", (e as Error).message));
}

/** 자동 발주: 믿고 맡긴 메일 공급처에 새 발주를 바로 보낸다. 메일이 실패하면 두 시간 동안 다음 실행 때마다 다시 보낸다. */
async function mailAuto(sellerId: string, plan: PlanId) {
  if (!process.env.SMTP_URL || !hasFeature(plan, "autoOrder")) return;
  const groups = await withSeller(sellerId, (tx) => tx`
    select s.id, array_agg(po.id) as po_ids
    from purchase_orders po join orders o on o.id = po.order_id join suppliers s on s.id = po.supplier_id join automation_settings a on a.auto_order
    where po.status = 'sent' and po.sheet_sent_at is null and po.sent_at > now() - interval '2 hours' and not ${claimOpen(tx)}
      and s.trusted and s.connect_type = 'email' and s.contact_email is not null
      and cardinality(coalesce(s.order_times, a.order_times, '{}')) = 0 -- 시각을 정한 공급처는 sendScheduled 가 보낸다
    group by s.id`);
  for (const g of groups) await mailSheet(sellerId, g.id, g.po_ids).catch((e) => console.error("발주 메일 실패", (e as Error).message));
}

/**
 * 정한 시각이 된 공급처에 새 발주만 모아 보낸다(자동 발주 켬 + 믿고 맡긴 공급처). 메일 주소가 있으면 메일, 없으면 알림톡.
 * 보내기 전에 시각을 먼저 찍어 정기 실행이 겹쳐도 한 번만 나가고, 실패하면 되돌려 다음 실행 때 다시 보낸다.
 */
export async function sendScheduled(sellerId: string, plan: PlanId, now = new Date()) {
  const mail = !!process.env.SMTP_URL, talk = alimtalkReady();
  if ((!mail && !talk) || !hasFeature(plan, "autoOrder")) return 0;
  const due = await withSeller(sellerId, async (tx) => {
    const a = await automationOf(tx, sellerId);
    if (!a.auto_order) return [];
    const sups = await tx`
      select id, order_times, last_scheduled_at, contact_email from suppliers where trusted and mall_session_enc is null
        and ((${mail} and contact_email is not null) or (${talk} and contact_email is null and contact_phone is not null)) for update`;
    const out: { id: string; last: Date | null; mail: boolean }[] = [];
    for (const s of sups) {
      if (!dueSlot(s.order_times ?? a.order_times, a.skip_holidays, s.last_scheduled_at, now)) continue;
      await tx`update suppliers set last_scheduled_at = ${now} where id = ${s.id}`;
      out.push({ id: s.id, last: s.last_scheduled_at, mail: !!s.contact_email });
    }
    return out;
  });
  let mailed = 0;
  for (const s of due) {
    const fresh = await withSeller(sellerId, (tx) => tx`select id from purchase_orders where supplier_id = ${s.id} and status = 'sent' and sheet_sent_at is null`);
    if (!fresh.length) continue;
    const ids = fresh.map((r) => r.id as string);
    try { mailed += await (s.mail ? mailSheet(sellerId, s.id, ids) : notifySupplier(sellerId, plan, s.id, ids)); }
    catch { await withSeller(sellerId, (tx) => tx`update suppliers set last_scheduled_at = ${s.last} where id = ${s.id}`); }
  }
  return mailed;
}

export async function markManual(sellerId: string, orderId: string) {
  await withSeller(sellerId, (tx) => tx`update orders set status = 'manual' where id = ${orderId} and status = 'new'`);
}

/**
 * 송장 입력. 공급사 링크에서 올 때는 supplierId 로 그 공급사 발주만 고칠 수 있다.
 * 입력하자마자 판매처 등록을 시도한다.
 */
export async function submitTracking(sellerId: string, poId: string, carrier: string, tracking: string, supplierId?: string) {
  await saveTracking(sellerId, poId, carrier, tracking, supplierId);
  await pushTracking(sellerId, poId).catch(() => {}); // 실패는 push_failed 로 남고 retryPushes 가 다시 해 본다
}

async function saveTracking(sellerId: string, poId: string, carrier: string, tracking: string, supplierId?: string) {
  const num = tracking.replace(/[\s-]/g, "");
  if (!CARRIERS.includes(carrier)) throw new Error("택배사를 골라 주세요");
  if (!/^[0-9A-Za-z]{8,20}$/.test(num)) throw new Error("송장번호를 확인해 주세요 (숫자·영문 8~20자)");
  const r = await withSeller(sellerId, (tx) => tx`
    update purchase_orders set status = 'shipped', carrier = ${carrier}, tracking_number = ${num}, shipped_at = now(), push_error = null, push_tries = 0
    where id = ${poId} and status in ('sent', 'shipped', 'push_failed')
      and (${supplierId ?? null}::uuid is null or supplier_id = ${supplierId ?? null}::uuid)`);
  if (!r.count) throw new Error("이미 판매처에 등록된 송장이거나 없는 발주예요");
}

/** 판매처 등록이 안 된 송장을 10분, 30분, 1시간 반, 4시간 반, 13시간 반 뒤에 다시 등록해 본다. 그래도 안 되면 셀러가 본다. */
async function retryPushes(sellerId: string, platform: Platform) {
  const due = await withSeller(sellerId, (tx) => tx`
    update purchase_orders po set push_tries = push_tries + 1 from orders o
    where o.id = po.order_id and o.platform = ${platform} and not o.is_test and not ${claimOpen(tx)} and po.status in ('shipped', 'push_failed')
      and po.push_tries < 5 and po.shipped_at < now() - interval '10 minutes' * power(3, po.push_tries)
    returning po.id`);
  for (const r of due) await pushTracking(sellerId, r.id).catch(() => {});
}

/** 송장을 그 주문의 판매처에 등록. 테스트 주문은 실제 호출 없이 등록됨으로 표시한다. */
export async function pushTracking(sellerId: string, poId: string) {
  const [x] = await withSeller(sellerId, (tx) => tx`
      update purchase_orders po set push_error = null from orders o
      where po.id = ${poId} and o.id = po.order_id and po.status in ('shipped', 'push_failed')
      returning po.status, po.carrier, po.tracking_number, po.push_tries, o.platform, o.market_ref, o.temu_parent_order_sn, o.temu_order_sn,
        o.temu_goods_id, o.temu_sku_id, o.quantity, o.is_test`);
  if (!x) throw new Error("송장을 받은 발주만 판매처에 등록할 수 있어요");
  if (x.platform === "file" && !x.is_test) return; // 엑셀로 넣은 주문은 송장 파일로 내보낼 때 끝난다
  try {
    const m = x.is_test ? null : (await liveMarkets(sellerId)).find((m) => m.platform === x.platform);
    if (!m && !x.is_test) throw new Error(`${PLATFORM_NAMES[x.platform as Platform]} 연결이 꺼져 있어요. 설정에서 연결한 뒤 다시 등록해 주세요`);
    const box = x.market_ref.shipmentBoxId; // 쿠팡 묶음배송
    const mates = m && box ? await withSeller(sellerId, (tx) => tx`
      select o.market_ref from purchase_orders po join orders o on o.id = po.order_id
      where o.platform = ${x.platform} and o.market_ref->>'shipmentBoxId' = ${String(box)} and po.id <> ${poId}
        and po.tracking_number = ${x.tracking_number} and po.status in ('shipped', 'push_failed', 'pushed')`) : [];
    if (m) await market.ship(m, {
      parentOrderSn: x.temu_parent_order_sn, orderSn: x.temu_order_sn, goodsId: x.temu_goods_id, skuId: x.temu_sku_id,
      quantity: x.quantity, carrier: x.carrier, trackingNumber: x.tracking_number, ref: x.market_ref, retry: x.status === "push_failed" || x.push_tries > 0, mates: mates.map((r) => r.market_ref),
    });
    await withSeller(sellerId, (tx) => tx`update purchase_orders set status = 'pushed', pushed_at = now() where id = ${poId} and tracking_number = ${x.tracking_number}`); // 그새 송장을 고쳤으면 고친 것으로 다시 등록해야 한다
  } catch (e) {
    await withSeller(sellerId, (tx) => tx`
      update purchase_orders set status = 'push_failed', push_error = ${(e as Error).message.slice(0, 500)} where id = ${poId} and status <> 'pushed' and tracking_number = ${x.tracking_number}`);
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
  const told = await withSeller(sellerId, async (tx) => {
    const [o] = await tx`select id, status, platform, temu_parent_order_sn, temu_order_sn, goods_name, is_test from orders where id = ${orderId} for update`;
    if (!o || o.status === "canceled") return;
    const [po] = await tx`select * from purchase_orders where order_id = ${orderId} for update`;
    if (po && !["sent", "canceled"].includes(po.status)) throw new Error("공급사가 이미 보낸 주문이에요. 반품으로 처리해 주세요");
    await tx`update orders set status = 'canceled', cancel_reason = ${reason} where id = ${orderId}`;
    if (po && po.status === "sent") {
      await tx`update purchase_orders set status = 'canceled' where id = ${po.id}`;
      // 합포장이라 나머지가 그대로 나가면 배송비는 남은 발주로 옮긴다(이미 지급했으면 배송비는 빼고 돌려받는다).
      const [rest] = po.ship_krw ? await sameParcel(tx, po.supplier_id, o.platform, o.temu_parent_order_sn, orderId) : [];
      if (rest && !po.payout_id && !rest.payout_id) {
        await tx`update purchase_orders set cost_krw = cost_krw + ${po.ship_krw}, ship_krw = ${po.ship_krw} where id = ${rest.id}`;
        await tx`update purchase_orders set cost_krw = cost_krw - ship_krw, ship_krw = 0 where id = ${po.id}`;
      }
      if (po.payout_id) await tx`
        insert into supplier_claims (seller_id, supplier_id, po_id, amount_krw)
        values (${sellerId}, ${po.supplier_id}, ${po.id}, ${po.cost_krw - (rest ? po.ship_krw : 0)}) on conflict (po_id) do nothing`;
      if (po.sheet_sent_at && !o.is_test) return { id: po.id as string, msg: `${o.temu_order_sn} ${o.goods_name}: 취소된 주문이에요. 보내지 마세요` };
    }
  });
  if (told) await tellSupplier(sellerId, told.id, told.msg);
}

/** 공급사가 아직 안 보낸 판매처 주문. */
const unshipped = async (sellerId: string, platform: Platform) => (await withSeller(sellerId, (tx) => tx`
  select o.id, o.temu_order_sn, o.temu_parent_order_sn, o.market_ref from orders o left join purchase_orders po on po.order_id = o.id
  where not o.is_test and o.platform = ${platform} and (o.status = 'new' or (o.status = 'ordered' and po.status = 'sent'))`))
  .map((o) => ({ id: o.id as string, orderSn: o.temu_order_sn as string, parentOrderSn: o.temu_parent_order_sn as string, ref: o.market_ref }));

/** 판매처에서 취소된 주문을 찾아 반영한다(공급사가 아직 안 보낸 것만 확인). */
async function syncCancellations(sellerId: string, m: MarketCreds) {
  const open = await unshipped(sellerId, m.platform);
  if (!open.length) return;
  const gone = await market.canceled(m, open);
  for (const o of open) {
    if (gone.has(o.orderSn)) {
      await cancelOrder(sellerId, o.id, `${PLATFORM_NAMES[m.platform]}에서 취소됨`).catch((e) => console.error("취소 반영 실패", o.id, e));
    }
  }
}

/** 판매처에 들어온 취소·반품·교환 요청을 표시한다. 요청이 열려 있는 동안은 발주를 내보내지 않는다. 승인·환불은 셀러가 판매처에서 한다. */
async function syncClaims(sellerId: string, m: MarketCreds, since: Date) {
  const found = await market.claims(m, since, await unshipped(sellerId, m.platform));
  if (found.length) await withSeller(sellerId, async (tx) => {
    for (const c of found) {
      const mine = tx`platform = ${m.platform} and temu_order_sn = ${c.orderSn} and status <> 'canceled'`;
      if (c.state === "rejected") await tx`update orders set claim_kind = null, claim_at = null, claim_done_at = null, claim_note = '' where ${mine} and claim_done_at is null`;
      // 셀러가 이미 끝냈다고 한 요청은 다시 열지 않는다.
      else if (c.state === "open") await tx`
        update orders set claim_kind = ${c.kind}, claim_at = now(), claim_done_at = null, claim_note = ${c.note.slice(0, 200)}
        where ${mine} and claim_kind is distinct from ${c.kind}`;
      else await tx`
        update orders set claim_kind = ${c.kind}, claim_at = coalesce(claim_at, now()), claim_done_at = now()
        where ${mine} and (claim_kind is distinct from ${c.kind} or claim_done_at is null)`;
    }
  });
}

/** 셀러가 직접 적는 반품·교환·취소 요청(판매처가 알려 주지 않는 곳). */
export async function openClaim(sellerId: string, orderId: string, kind: string, note: string) {
  if (!Object.hasOwn(CLAIMS, kind)) throw new Error("반품·교환·취소 중에서 골라 주세요");
  const r = await withSeller(sellerId, (tx) => tx`
    update orders set claim_kind = ${kind}, claim_at = now(), claim_done_at = null, claim_note = ${note.slice(0, 200)} where id = ${orderId} and status = 'ordered'`);
  if (!r.count) throw new Error("발주한 주문만 접수할 수 있어요");
}

/** 고객이 거둬들였거나 판매처에서 거절한 요청을 없애고 원래대로 진행한다. 판매처에 요청이 남아 있으면 다음 수집 때 다시 표시된다. */
export const dropClaim = (sellerId: string, orderId: string) => withSeller(sellerId, (tx) => tx`
  update orders set claim_kind = null, claim_at = null, claim_note = '' where id = ${orderId} and claim_done_at is null`);

/** 환불·교환까지 끝냈다. 공급처에서 돌려받을 돈이 있으면 환급 대기로 남겨 다음 지급에서 뺀다. */
export async function finishClaim(sellerId: string, orderId: string, refundKrw: number) {
  await withSeller(sellerId, async (tx) => {
    const [o] = await tx`
      update orders o set claim_done_at = now() where o.id = ${orderId} and ${claimOpen(tx)}
      returning (select row_to_json(po) from purchase_orders po where po.order_id = o.id) as po`;
    if (!o) throw new Error("이미 끝낸 요청이에요");
    if (!refundKrw) return;
    if (!o.po || refundKrw > o.po.cost_krw) throw new Error("공급처에 낸 금액보다 많이 돌려받을 수는 없어요");
    await tx`
      insert into supplier_claims (seller_id, supplier_id, po_id, amount_krw) values (${sellerId}, ${o.po.supplier_id}, ${o.po.id}, ${refundKrw})
      on conflict (po_id) do nothing`;
  });
}

/**
 * 발송지연. 스마트스토어는 공식 API로 판매처에 바로 알리고, 다른 판매처는 셀러가 판매처 화면에서 처리한 날짜를 적어 기한만 맞춘다.
 * 새 기한은 그날 밤까지다.
 */
export async function delayOrder(sellerId: string, orderId: string, day: string, reason: string) {
  const due = kstDate(`${day} 23:59:59`);
  if (!due || !/^\d{4}-\d\d-\d\d$/.test(day) || +due < Date.now() || +due > Date.now() + 90 * 864e5) throw new Error("보낼 수 있는 날짜를 골라 주세요(90일 안)");
  if (!Object.hasOwn(DELAY_REASONS, reason)) throw new Error("이유를 골라 주세요");
  const [o] = await withSeller(sellerId, (tx) => tx`
    select o.* from orders o left join purchase_orders po on po.order_id = o.id
    where o.id = ${orderId} and (o.status = 'new' or (o.status = 'ordered' and po.status = 'sent'))`);
  if (!o) throw new Error("아직 안 보낸 주문만 미룰 수 있어요");
  if (o.platform === "naver" && !o.is_test) {
    const m = (await liveMarkets(sellerId)).find((x) => x.platform === "naver");
    if (!m) throw new Error("스마트스토어 연결이 꺼져 있어요. 설정에서 연결해 주세요");
    await market.delay(m, { orderSn: o.temu_order_sn, parentOrderSn: o.temu_parent_order_sn, ref: o.market_ref }, due, reason);
  }
  await withSeller(sellerId, (tx) => tx`update orders set ship_by = ${due}, delay_reason = ${reason} where id = ${orderId}`);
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
    select c.*, o.goods_name, o.temu_order_sn, po.mall_order_no from supplier_claims c
    join purchase_orders po on po.id = c.po_id join orders o on o.id = po.order_id
    where c.supplier_id = ${supplierId} and c.status = 'open' order by c.created_at`);

/** 공급사 링크에 "보내지 마세요"로 보여 줄 최근 취소 발주. */
export const recentCanceled = (sellerId: string, supplierId: string) =>
  withSeller(sellerId, (tx) => tx`
    select po.id, o.goods_name, o.temu_order_sn, o.spec, o.quantity from purchase_orders po join orders o on o.id = po.order_id
    where po.supplier_id = ${supplierId} and po.status = 'canceled' and po.sent_at > now() - interval '14 days' order by po.sent_at desc`);

export const listPayouts = (sellerId: string, supplierId: string) =>
  withSeller(sellerId, (tx) => tx`select * from payouts where supplier_id = ${supplierId} order by paid_at desc limit 50`);

const g = globalThis as unknown as { __syncing?: boolean };

/**
 * 유료 셀러를 모두 돈다(정기 실행용): 주문을 가져온 뒤, 시각이 된 공급처에 발주서를 보낸다. 다섯 명씩 동시에 돌고,
 * 앞 실행이 안 끝났으면 겹쳐 돌지 않는다.
 * shortcut: 겹침은 서버 한 대 안에서만 막는다. 앱 서버를 여러 대로 늘리면 DB 잠금으로 옮긴다.
 */
export async function syncAllSellers() {
  if (g.__syncing) return { skipped: "앞 실행이 아직 도는 중" };
  g.__syncing = true;
  try { return await syncEach(); } finally { g.__syncing = false; }
}

async function syncEach() {
  const sellers = await sql`
    select s.id, s.plan from sellers s where s.plan in ('standard', 'pro') and (s.plan_until is null or s.plan_until > now())
      and (exists (select 1 from store_connections c where c.seller_id = s.id and not c.test_mode)
        or exists (select 1 from automation_settings a where a.seller_id = s.id and a.auto_order)
        or exists (select 1 from suppliers m where m.seller_id = s.id and m.mall_session_enc is not null))`;
  const result: Record<string, number | string> = {};
  const one = async (s: { id: string; plan: PlanId }) => {
    try { result[s.id] = await syncOrders(s.id, s.plan); } catch (e) { result[s.id] = (e as Error).message; }
    await syncMalls(s.id, s.plan).catch((e) => console.error("도매몰 동기화 실패", s.id, e));
    await sendScheduled(s.id, s.plan).catch((e) => console.error("시간 맞춘 발주 실패", s.id, e));
    await autoNotices(s.id, s.plan).catch((e) => console.error("알림톡 실패", s.id, e));
    await sendDigest(s.id).catch((e) => console.error("알림 메일 실패", s.id, e));
  };
  const replies = pullReplies().catch((e) => console.error("답장 메일함을 열지 못함", (e as Error).message));
  const queue = sellers.values();
  await Promise.all(Array.from({ length: 5 }, async () => { for (const s of queue) await one(s as unknown as { id: string; plan: PlanId }); }));
  await replies;
  return result;
}
