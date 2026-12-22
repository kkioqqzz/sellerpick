import { sql, withSeller } from "./db";
import { grant } from "./credits";
import { rewardInviter } from "./invites";
import { discountOf } from "./payouts";
import { PLANS, type PlanId } from "./plans";

// 운영자 전용. 셀러 경계를 넘는 조회라 호출 전에 requireAdmin() 으로 막는다.
export const listSellersForAdmin = () => sql<{ id: string; email: string; name: string; plan: PlanId; discount: number; credits: number; products: number; orders: number; created_at: Date }[]>`
  select s.id, s.email, s.name, s.plan, s.created_at, ${discountOf(sql`s.id`)} as discount,
    (select coalesce(sum(delta), 0) from credit_ledger c where c.seller_id = s.id)::int as credits,
    (select count(*) from products p where p.seller_id = s.id)::int as products,
    (select count(*) from orders o where o.seller_id = s.id and not o.is_test)::int as orders
  from sellers s order by s.created_at desc limit 500`;

export async function adminGrantCredits(sellerId: string, amount: number, reason: string) {
  if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 100000) throw new Error("크레딧 수를 확인해 주세요");
  await withSeller(sellerId, (tx) => grant(tx, sellerId, amount, reason || (amount > 0 ? "계좌이체 충전" : "운영자 차감"), undefined, "buy"));
}

export async function adminSetPlan(sellerId: string, plan: string) {
  if (!(plan in PLANS)) throw new Error("없는 요금제예요");
  await sql`update sellers set plan = ${plan} where id = ${sellerId}`;
  if (plan !== "free") await rewardInviter(sellerId, "paid");
}
