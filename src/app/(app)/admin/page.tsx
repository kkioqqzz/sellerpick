import { requireAdmin } from "@/lib/auth";
import { listSellersForAdmin } from "@/lib/admin";
import { PLANS, type PlanId } from "@/lib/plans";
import { adminCreditsAction, adminPlanAction } from "../../actions";
import { Flash, Top, type Search } from "@/components/ui";

const day = (d: Date) => new Date(d).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" });

// 운영자 화면: 계좌이체를 확인한 뒤 크레딧을 넣거나 요금제를 바꾼다. ADMIN_EMAILS 에 있는 계정만 열린다.
export default async function Admin({ searchParams }: { searchParams: Search }) {
  await requireAdmin();
  const sellers = await listSellersForAdmin();
  return (
    <>
      <Top title={`운영 · 셀러 ${sellers.length}명`} back="/more" />
      <p className="hint" style={{ margin: "-12px 0 12px" }}>입금을 확인한 뒤 크레딧을 넣거나 요금제를 켜요. 같은 요금제를 또 넣으면 남은 기간 뒤로 이어져요.</p>
      <Flash searchParams={searchParams} ok={{ granted: "크레딧을 반영했어요.", planned: "요금제를 바꿨어요." }} />
      <div className="panel">
        {sellers.map((x) => (
          <div key={x.id}>
            <div className="row">
              <span className="t">
                <b>{x.name} <span className="sub small">{x.email}</span></b>
                <small>{PLANS[x.plan].name}{x.plan_until && ` ${day(x.plan_until)}까지`} · 크레딧 {x.credits} · 상품 {x.products} · 실제 주문 {x.orders} · 가입 {day(x.created_at)}</small>
              </span>
            </div>
            <div className="grid2" style={{ marginTop: 12 }}>
              <form action={adminCreditsAction.bind(null, x.id)} className="inline">
                <input name="amount" inputMode="numeric" placeholder="크레딧 (빼려면 -)" aria-label={`${x.name} 크레딧`} style={{ maxWidth: 140 }} />
                <input name="reason" placeholder="사유 (예: 12/9 입금 1만원)" aria-label={`${x.name} 크레딧 사유`} />
                <button className="btn sm">반영</button>
              </form>
              <form action={adminPlanAction.bind(null, x.id)} className="inline">
                <select name="plan" defaultValue={x.plan} aria-label={`${x.name} 요금제`}>
                  {(Object.keys(PLANS) as PlanId[]).map((id) => <option key={id} value={id}>{PLANS[id].name}</option>)}
                </select>
                <input name="months" inputMode="numeric" defaultValue={1} aria-label={`${x.name} 기간(개월)`} style={{ maxWidth: 56 }} />
                <span className="sub small">개월</span>
                <button className="btn sm">반영</button>
              </form>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
