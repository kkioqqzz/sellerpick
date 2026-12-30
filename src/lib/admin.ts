import { sql, withSeller } from "./db";
import { grant } from "./credits";
import { rewardInviter } from "./invites";
import { discountOf } from "./payouts";
import { PLANS, type PlanId } from "./plans";

// 운영자 전용. 셀러 경계를 넘는 조회라 호출 전에 requireAdmin() 으로 막는다.
export const listSellersForAdmin = () => sql<{ id: string; email: string; name: string; plan: PlanId; plan_until: Date | null; discount: number; credits: number; products: number; orders: number; created_at: Date }[]>`
  select s.id, s.email, s.name, s.plan, s.plan_until, s.created_at, ${discountOf(sql`s.id`)} as discount,
    (select coalesce(sum(delta), 0) from credit_ledger c where c.seller_id = s.id)::int as credits,
    (select count(*) from products p where p.seller_id = s.id)::int as products,
    (select count(*) from orders o where o.seller_id = s.id and not o.is_test)::int as orders
  from sellers s order by s.created_at desc limit 500`;

export async function adminGrantCredits(sellerId: string, amount: number, reason: string) {
  if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 100000) throw new Error("크레딧 수를 확인해 주세요");
  await withSeller(sellerId, (tx) => grant(tx, sellerId, amount, reason || (amount > 0 ? "계좌이체 충전" : "운영자 차감"), undefined, "buy"));
}

/**
 * 입금 확인 후 요금제를 months 달 켠다. 같은 요금제를 또 넣으면 남은 기간 뒤로 이어 붙이고,
 * 다른 유료 요금제로 바꾸면 남은 기간을 가격 비율로 바꿔 얹는다(스탠다드 20일 → 프로 약 10일). 무료로 바꾸면 기간이 없다.
 */
export async function adminSetPlan(sellerId: string, plan: string, months = 1) {
  if (!(plan in PLANS)) throw new Error("없는 요금제예요");
  if (!Number.isInteger(months) || months < 1 || months > 24) throw new Error("기간은 1~24개월이에요");
  await sql`
    update sellers set
      credit_from = case when ${plan} = 'free' then null when plan_until > now() then coalesce(credit_from, now()) else now() end, -- 이어 내거나 바꿔도 크레딧 받는 날은 그대로
      plan_until = case when ${plan} = 'free' then null
        else now() + (case when plan_until > now() then (plan_until - now()) * (case plan when 'standard' then ${PLANS.standard.priceKrw}::float8 when 'pro' then ${PLANS.pro.priceKrw}::float8 else 0 end
          / ${PLANS[plan as PlanId].priceKrw || 1}::float8) else interval '0' end) + make_interval(months => ${months}) end,
      plan = ${plan}
    where id = ${sellerId}`;
  if (plan !== "free") await rewardInviter(sellerId, "paid");
}
