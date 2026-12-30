import { sql, withSeller } from "./db";
import { decrypt, encrypt } from "./crypto";
import { normalizeCarrier } from "./order-sheet";
import { automationOf } from "./automation";
import { hasFeature, type PlanId } from "./plans";
import { MALLS, MallError, type Mall, type MallAdapter } from "./mall-base";
import { domeggook } from "./domeggook";
import { ownerclan } from "./ownerclan";
import { openPurchaseOrders, submitTracking } from "./orders";

// 도매몰에 주문을 넣고 송장을 가져온다. 주문은 셀러가 도매몰에 충전해 둔 돈으로 바로 결제된다.
const ADAPTERS: Record<Mall, MallAdapter<any>> = { domeggook, ownerclan };

const store = (sellerId: string, supplierId: string, mall: Mall, c: object) => withSeller(sellerId, (tx) => tx`
  update suppliers set mall = ${mall}, mall_session_enc = ${encrypt(JSON.stringify(c))}, mall_error = null where id = ${supplierId} and connect_type = 'api'`);
const setError = (sellerId: string, supplierId: string, msg: string | null) =>
  withSeller(sellerId, (tx) => tx`update suppliers set mall_error = ${msg} where id = ${supplierId}`);

export async function connectMall(sellerId: string, supplierId: string, mall: Mall, f: { apiKey: string; id: string; pw: string; market: string; ip: string }) {
  if (!Object.hasOwn(MALLS, mall)) throw new Error("도매몰을 골라 주세요");
  await store(sellerId, supplierId, mall, await ADAPTERS[mall].connect(f));
}

export const disconnectMall = (sellerId: string, supplierId: string) =>
  withSeller(sellerId, (tx) => tx`update suppliers set mall_session_enc = null, mall_error = null where id = ${supplierId}`);

async function open(sellerId: string, supplierId: string) {
  const [s] = await withSeller(sellerId, (tx) => tx`select mall, mall_session_enc from suppliers where id = ${supplierId} and connect_type = 'api'`);
  if (!s?.mall_session_enc) throw new Error("도매몰을 먼저 연결해 주세요");
  const api = ADAPTERS[s.mall as Mall], c = await api.open(JSON.parse(decrypt(s.mall_session_enc)));
  await store(sellerId, supplierId, s.mall, c);
  return { api, c };
}

/** 도매꾹 상품 링크를 연결된 계정의 공식 API 로 읽는다. 도매꾹을 연결한 공급처가 없으면 null. */
export async function draftFromMall(sellerId: string, url: string) {
  const code = /(?:\/|no=)(\d{5,10})(?=$|[/?&#])/.exec(url)?.[1];
  if (!code) throw new Error("도매꾹 상품 주소가 아니에요. 상품번호가 들어 있는 주소를 넣어 주세요");
  const [s] = await withSeller(sellerId, (tx) => tx`select id from suppliers where connect_type = 'api' and mall = 'domeggook' and mall_session_enc is not null order by created_at limit 1`);
  if (!s) return null;
  const { api, c } = await open(sellerId, s.id);
  return { ...(await api.draft!(c, code)), supplierId: s.id as string, code };
}

const BATCH = 20; // 한 번에 넣는 주문 수. 도매몰에 몰아서 보내지 않는다

/**
 * 아직 어디에도 안 보낸 발주를 도매몰에 넣는다. 보내기 전에 '보내는 중'을 먼저 찍어서 두 번 누르거나 정기 실행이 겹쳐도
 * 한 번만 나가고, 들어갔는지 모르는 실패는 셀러가 확인할 때까지 다시 보내지 않는다(두 번 결제 방지).
 * auto 면 자동 지급과 같은 건별·하루 한도 안에서만 넣는다.
 */
export async function placeMallOrders(sellerId: string, supplierId: string, auto = false) {
  const { api, c } = await open(sellerId, supplierId);
  const [{ name: shop }] = await sql`select name from sellers where id = ${sellerId}`;
  const waiting = await withSeller(sellerId, (tx) => tx`
    select po.id, po.cost_krw, po.ship_krw, o.spec, p.id as product_id, p.mall_options from purchase_orders po
    join orders o on o.id = po.order_id left join products p on p.id = o.product_id
    where po.supplier_id = ${supplierId} and po.status = 'sent' and po.sheet_sent_at is null and po.mall_order_no is null and not o.is_test
      and (o.claim_at is null or o.claim_done_at is not null) -- 취소·반품 요청이 열린 주문은 사지 않는다
      and (not ${auto} or po.mall_note is null) -- 한 번 막힌 주문은 셀러가 고친 뒤에만 다시 넣는다
    order by po.mall_note nulls first, po.sent_at limit ${BATCH}`);
  let placed = 0;
  const problems: string[] = [];
  for (const po of waiting) {
    const note = async (msg: string) => { problems.push(msg); await withSeller(sellerId, (tx) => tx`update purchase_orders set mall_note = ${msg} where id = ${po.id}`); };
    const spec = String(po.spec ?? "").trim(), option = spec ? po.mall_options?.[spec] : "";
    if (option === undefined) { await note(`'${spec}' 옵션을 도매몰 옵션에 이어 주세요`); continue; }
    const claim = await withSeller(sellerId, async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${"mall:" + sellerId}))`;
      const a = await automationOf(tx, sellerId);
      if (auto) {
        const [{ today }] = await tx`
          select coalesce(sum(cost_krw), 0)::int as today from purchase_orders
          where mall_sending_at >= date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul'`;
        const hold = po.cost_krw <= 0 ? "공급가가 없어 자동으로 넣지 않았어요"
          : po.cost_krw > a.pay_per_order_limit_krw ? "건별 한도를 넘어 자동으로 넣지 않았어요"
          : today + po.cost_krw > a.pay_daily_limit_krw ? "오늘 한도를 넘어 자동으로 넣지 않았어요" : null;
        if (hold) return { hold };
      }
      const r = await tx`
        update purchase_orders set mall_sending_at = now(), sheet_sent_at = now(), mall_note = null
        where id = ${po.id} and status = 'sent' and sheet_sent_at is null`;
      return { hold: null, ok: !!r.count, limit: a.pay_per_order_limit_krw };
    });
    if (claim.hold) { await note(claim.hold); continue; }
    if (!claim.ok) continue; // 그새 취소됐거나 발주서로 나갔다
    try {
      const [l] = await openPurchaseOrders(sellerId, supplierId, [po.id]);
      if (!l) continue;
      const no = await api.order(c, { code: l.supplier_code.trim(), option, qty: l.quantity, recipient: l.recipient, shop, orderNo: l.temu_order_sn },
        { goods: po.cost_krw - po.ship_krw || Infinity, total: auto ? claim.limit! : Infinity }); // 공급가를 안 적은 상품은 견줄 값이 없다
      await placedAs(sellerId, po.id, no);
      placed++;
    } catch (e) {
      const known = e instanceof MallError;
      if (!known) console.error("도매몰 주문 실패", po.id, e);
      if (known && !e.unsure) {
        await withSeller(sellerId, (tx) => tx`update purchase_orders set mall_sending_at = null, sheet_sent_at = null where id = ${po.id} and mall_order_no is null`);
        await note(e.message);
      } else await note(`${known ? e.message : "문제가 생겼어요"}. 주문이 들어갔는지 도매몰에서 확인해 주세요`);
    }
  }
  return { placed, problems };
}

/** 도매몰 주문번호를 적고, 도매몰에서 이미 결제했으니 지급까지 끝난 것으로 남긴다. */
async function placedAs(sellerId: string, poId: string, no: string) {
  return withSeller(sellerId, async (tx) => {
    const [po] = await tx`
      update purchase_orders po set mall_order_no = ${no}, mall_checked_at = null, mall_note = null, sheet_sent_at = coalesce(po.sheet_sent_at, now())
      from suppliers s where po.id = ${poId} and s.id = po.supplier_id and s.connect_type = 'api' and po.status in ('sent', 'canceled')
      returning po.supplier_id, po.cost_krw, po.payout_id, po.status`;
    if (!po) throw new Error("송장을 기다리는 발주가 아니에요");
    if (!po.payout_id) {
      const [p] = await tx`
        insert into payouts (seller_id, supplier_id, amount_krw, memo, method)
        values (${sellerId}, ${po.supplier_id}, ${po.cost_krw}, ${`도매몰 결제 ${no}`}, 'mall') returning id`;
      await tx`update purchase_orders set payout_id = ${p.id} where id = ${poId}`;
    }
    // 주문을 넣는 사이에 고객이 취소했다면 도매몰에서 돌려받을 돈으로 남긴다.
    if (po.status === "canceled") await tx`
      insert into supplier_claims (seller_id, supplier_id, po_id, amount_krw)
      values (${sellerId}, ${po.supplier_id}, ${poId}, ${po.cost_krw}) on conflict (po_id) do nothing`;
  });
}

/** 셀러가 도매몰에서 직접 넣었거나 확인한 주문번호를 적는다. */
export async function setMallOrderNo(sellerId: string, poId: string, no: string) {
  if (!/^[0-9A-Za-z]{4,30}$/.test(no)) throw new Error("도매몰 주문번호를 확인해 주세요 (숫자·영문)");
  await placedAs(sellerId, poId, no).catch((e) => { throw e.code === "23505" ? new Error("이미 다른 발주에 적은 주문번호예요") : e; });
}

/** 도매몰에 안 들어간 걸 셀러가 확인했을 때 다시 넣을 수 있게 푼다. */
export const releaseMallOrder = (sellerId: string, poId: string) => withSeller(sellerId, (tx) => tx`
  update purchase_orders set mall_sending_at = null, sheet_sent_at = null, mall_note = null
  where id = ${poId} and status = 'sent' and mall_order_no is null and mall_sending_at < now() - interval '2 minutes'`);

/** 판매처 옵션 글자를 도매몰 옵션에 잇는다. 빈 값은 도매몰 상품에 옵션이 없다는 뜻. */
export async function setMallOption(sellerId: string, poId: string, option: string) {
  await withSeller(sellerId, async (tx) => {
    const [o] = await tx`select o.product_id, o.spec from purchase_orders po join orders o on o.id = po.order_id where po.id = ${poId}`;
    if (!o?.product_id) throw new Error("상품이 이어져 있지 않은 주문이에요");
    const add = { [String(o.spec).trim()]: option.slice(0, 200) };
    await tx`update products set mall_options = mall_options || ${tx.json(add)} where id = ${o.product_id}`;
    await tx`
      update purchase_orders po set mall_note = null from orders x
      where x.id = po.order_id and x.product_id = ${o.product_id} and x.spec = ${o.spec} and po.status = 'sent' and po.mall_sending_at is null`;
  });
}

/** 송장이 나왔으면 판매처 등록까지 넘긴다. 도매몰에 부담을 주지 않게 한 주문은 2시간에 한 번, 한 번에 50건까지. */
async function pullTracking(sellerId: string, supplierId: string) {
  // 물어보기 전에 시각을 찍어 정기 실행이 겹쳐도 같은 주문을 두 번 묻지 않는다.
  const pos = await withSeller(sellerId, (tx) => tx`
    update purchase_orders set mall_checked_at = now() where id in (
      select id from purchase_orders where supplier_id = ${supplierId} and status = 'sent' and mall_order_no is not null
        and (mall_checked_at is null or mall_checked_at < now() - interval '2 hours')
      order by mall_checked_at nulls first limit 50 for update skip locked)
    returning id, mall_order_no`);
  if (!pos.length) return 0;
  const { api, c } = await open(sellerId, supplierId);
  let done = 0;
  for (const po of pos) {
    let msg: string | null = null;
    try {
      const t = await api.track(c, po.mall_order_no);
      if (t.canceled) msg = "도매몰에서 취소된 주문이에요";
      else if (t.num) {
        const carrier = normalizeCarrier(t.carrier);
        if (carrier) { await submitTracking(sellerId, po.id, carrier, t.num); done++; }
        else msg = `택배사 '${t.carrier}'는 모르는 이름이라 송장 ${t.num}을 직접 넣어 주세요`;
      }
    } catch (e) { msg = (e as Error).message.slice(0, 200); }
    await withSeller(sellerId, (tx) => tx`update purchase_orders set mall_note = ${msg} where id = ${po.id}`);
  }
  return done;
}

/** 도매몰 상품이 품절·판매 종료됐거나 공급가보다 비싸졌는지 12시간에 한 번 본다. 한 번에 20개씩만 물어본다. */
export async function checkMallItems(sellerId: string, supplierId: string) {
  const due = await withSeller(sellerId, (tx) => tx`
    update products set mall_checked_at = now() where id in (
      select id from products where supplier_id = ${supplierId} and supplier_code <> '' and (mall_checked_at is null or mall_checked_at < now() - interval '12 hours')
      order by mall_checked_at nulls first limit 20 for update skip locked)
    returning id, supplier_code, cost_krw, mall_alert`);
  if (!due.length) return;
  const { api, c } = await open(sellerId, supplierId);
  if (!api.item) return;
  for (const p of due) {
    const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
    let msg: string | null;
    try {
      const it = await api.item(c, p.supplier_code.trim()), now = it.price(1);
      msg = !it.selling ? "도매몰에서 판매가 끝났어요. 판매처에서도 품절로 바꿔 주세요"
        : it.stock === 0 ? "도매몰에서 품절됐어요. 판매처에서도 품절로 바꿔 주세요"
        : p.cost_krw && now != null && now > p.cost_krw ? `공급가가 ${won(p.cost_krw)}에서 ${won(now)}으로 올랐어요. 판매가를 확인해 주세요` : null;
    } catch (e) {
      if (!(e instanceof MallError) || e.unsure) continue; // 연결 문제는 다음에 다시
      msg = `도매몰에서 상품을 찾지 못했어요. ${e.message}`;
    }
    if (msg !== p.mall_alert) await withSeller(sellerId, (tx) => tx`update products set mall_alert = ${msg}, mall_alert_at = now() where id = ${p.id}`);
  }
}

/** 정기 실행: 연결된 도매몰마다 송장을 가져오고, 믿고 맡긴 곳이면(자동 발주 켬) 새 발주를 넣는다. */
export async function syncMalls(sellerId: string, plan: PlanId) {
  const { sups, auto } = await withSeller(sellerId, async (tx) => ({
    sups: await tx`
      select s.id, s.trusted, exists (select 1 from purchase_orders po where po.supplier_id = s.id and po.status = 'sent' and po.sheet_sent_at is null) as fresh
      from suppliers s where s.connect_type = 'api' and s.mall_session_enc is not null`,
    auto: hasFeature(plan, "autoOrder") && (await automationOf(tx, sellerId)).auto_order,
  }));
  for (const s of sups) {
    try {
      await pullTracking(sellerId, s.id);
      await checkMallItems(sellerId, s.id);
      if (auto && s.trusted && s.fresh) await placeMallOrders(sellerId, s.id, true);
    } catch (e) {
      if (!(e instanceof MallError)) console.error("도매몰 동기화 실패", s.id, e);
      await setError(sellerId, s.id, e instanceof MallError ? e.message : "도매몰을 확인하지 못했어요. 다음 실행 때 다시 해요");
    }
  }
}
