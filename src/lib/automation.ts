import { withSeller, type Tx } from "./db";
import { hasFeature, type PlanId } from "./plans";

// 3단계 자동화. 발주서를 직접 보내며 시작해서, 결과를 본 공급사만 "믿고 맡김"으로 표시하고, 셀러가 각각 켠다.
export type Automation = {
  auto_order: boolean; auto_pay: boolean; pay_per_order_limit_krw: number; pay_daily_limit_krw: number;
  order_times: string[]; skip_holidays: boolean;
};
const DEFAULTS: Automation = { auto_order: false, auto_pay: false, pay_per_order_limit_krw: 100000, pay_daily_limit_krw: 500000, order_times: [], skip_holidays: true };

export async function automationOf(tx: Tx, sellerId: string): Promise<Automation> {
  const [a] = await tx<Automation[]>`select * from automation_settings where seller_id = ${sellerId}`;
  return a ?? DEFAULTS;
}

export const getAutomation = (sellerId: string) => withSeller(sellerId, (tx) => automationOf(tx, sellerId));

export async function saveAutomation(sellerId: string, plan: PlanId, f: Omit<Automation, "order_times" | "skip_holidays"> & Partial<Automation>) {
  const a = { ...DEFAULTS, ...f };
  if (a.auto_order && !hasFeature(plan, "autoOrder")) throw new Error("자동 발주는 프로 요금제에서 쓸 수 있어요");
  if (a.auto_pay && !hasFeature(plan, "autoPay")) throw new Error("자동 지급은 프로 요금제에서 쓸 수 있어요");
  await withSeller(sellerId, async (tx) => {
    // 이미 지난 시각으로 바꿔 저장해도 그 자리에서 나가지 않고 다음 시각부터.
    await tx`update suppliers set last_scheduled_at = now()`;
    await tx`
    insert into automation_settings (seller_id, auto_order, auto_pay, pay_per_order_limit_krw, pay_daily_limit_krw, order_times, skip_holidays)
    values (${sellerId}, ${a.auto_order}, ${a.auto_pay}, ${a.pay_per_order_limit_krw}, ${a.pay_daily_limit_krw}, ${a.order_times}, ${a.skip_holidays})
    on conflict (seller_id) do update set auto_order = excluded.auto_order, auto_pay = excluded.auto_pay,
      pay_per_order_limit_krw = excluded.pay_per_order_limit_krw, pay_daily_limit_krw = excluded.pay_daily_limit_krw,
      order_times = excluded.order_times, skip_holidays = excluded.skip_holidays, updated_at = now()`;
  });
}

/** 믿고 맡김 표시. 그 공급사로 송장까지 끝난 발주가 한 건 이상 있어야 켤 수 있다. */
export async function setTrusted(sellerId: string, supplierId: string, trusted: boolean) {
  await withSeller(sellerId, async (tx) => {
    if (trusted) {
      const [done] = await tx`select 1 from purchase_orders where supplier_id = ${supplierId} and status = 'pushed' limit 1`;
      if (!done) throw new Error("이 공급사로 송장까지 끝난 발주가 한 건 이상 있어야 맡길 수 있어요");
    }
    await tx`update suppliers set trusted = ${trusted} where id = ${supplierId}`;
  });
}

export async function addDeposit(sellerId: string, supplierId: string, amount: number, memo: string) {
  if (!(amount > 0)) throw new Error("예치금 금액을 적어 주세요");
  await withSeller(sellerId, (tx) => tx`
    insert into supplier_deposits (seller_id, supplier_id, amount_krw, memo)
    values (${sellerId}, (select id from suppliers where id = ${supplierId}), ${amount}, ${memo})`);
}

export async function depositBalance(tx: Tx, supplierId: string): Promise<number> {
  const [r] = await tx`
    select (select coalesce(sum(amount_krw), 0) from supplier_deposits where supplier_id = ${supplierId})
         - (select coalesce(sum(amount_krw), 0) from payouts where supplier_id = ${supplierId} and method = 'deposit') as b`;
  return Number(r.b);
}

/**
 * 새 발주를 공급사 예치금에서 자동 지급한다. 조건: 자동 지급 켬, 믿고 맡긴 공급사, 건별·일일 한도, 예치금 잔액.
 * 못 하면 pay_hold_reason 에 이유를 남기고 수동 지급으로 둔다. 발주 하나는 한 번만 지급된다(payout_id).
 */
export async function autoPay(sellerId: string, plan: PlanId, orderIds: string[]) {
  if (!orderIds.length || !hasFeature(plan, "autoPay")) return 0;
  return withSeller(sellerId, async (tx) => {
    const a = await automationOf(tx, sellerId);
    if (!a.auto_pay) return 0;
    await tx`select pg_advisory_xact_lock(hashtext(${"pay:" + sellerId}))`;
    const pos = await tx`
      select po.id, po.supplier_id, po.cost_krw, s.trusted from purchase_orders po join suppliers s on s.id = po.supplier_id
      where po.order_id = any(${orderIds}::uuid[]) and po.payout_id is null and po.status <> 'canceled'
        and s.mall_session_enc is null`; // 도매몰은 주문을 넣을 때 도매몰에서 바로 결제된다
    let paid = 0;
    for (const po of pos) {
      const [{ today }] = await tx`
        select coalesce(sum(amount_krw), 0)::int as today from payouts
        where method = 'deposit' and paid_at >= date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul'`;
      const hold = !po.trusted ? "믿고 맡긴 공급사가 아니에요"
        : po.cost_krw <= 0 ? "공급가가 없어요"
        : po.cost_krw > a.pay_per_order_limit_krw ? "건별 한도를 넘었어요"
        : today + po.cost_krw > a.pay_daily_limit_krw ? "오늘 한도를 넘었어요"
        : (await depositBalance(tx, po.supplier_id)) < po.cost_krw ? "예치금이 부족해요" : null;
      if (hold) { await tx`update purchase_orders set pay_hold_reason = ${hold} where id = ${po.id}`; continue; }
      const [p] = await tx`
        insert into payouts (seller_id, supplier_id, amount_krw, memo, method)
        values (${sellerId}, ${po.supplier_id}, ${po.cost_krw}, '예치금 자동 지급', 'deposit') returning id`;
      await tx`update purchase_orders set payout_id = ${p.id}, pay_hold_reason = null where id = ${po.id} and payout_id is null`;
      paid++;
    }
    return paid;
  });
}

/** 자동 발주: 믿고 맡긴 공급사의 상품으로 들어온 새 주문만 승인한다. */
export async function autoOrderCandidates(sellerId: string, plan: PlanId): Promise<string[]> {
  if (!hasFeature(plan, "autoOrder")) return [];
  return withSeller(sellerId, async (tx) => {
    if (!(await automationOf(tx, sellerId)).auto_order) return [];
    const rows = await tx`
      select o.id from orders o join products p on p.id = o.product_id join suppliers s on s.id = p.supplier_id
      where o.status = 'new' and s.trusted`;
    return rows.map((r) => r.id as string);
  });
}
