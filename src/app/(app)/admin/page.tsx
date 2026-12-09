import { requireAdmin } from "@/lib/auth";
import { listSellersForAdmin } from "@/lib/admin";
import { PLANS, type PlanId } from "@/lib/plans";
import { adminCreditsAction, adminPlanAction } from "../../actions";
import { Flash, type Search } from "@/components/ui";

// 운영자 화면: 계좌이체를 확인한 뒤 크레딧을 넣거나 요금제를 바꾼다. ADMIN_EMAILS 에 있는 계정만 열린다.
export default async function Admin({ searchParams }: { searchParams: Search }) {
  await requireAdmin();
  const sellers = await listSellersForAdmin();
  return (
    <>
      <div className="head"><div><h1>운영</h1><p className="sub">셀러 {sellers.length}명 · 입금 확인 후 크레딧·요금제를 바꿔요</p></div></div>
      <Flash searchParams={searchParams} ok={{ granted: "크레딧을 반영했어요.", planned: "요금제를 바꿨어요." }} />
      <div className="panel">
        {sellers.map((x) => (
          <div key={x.id}>
            <div className="row">
              <div className="grow">
                <p className="title">{x.name} <span className="sub small">{x.email}</span></p>
                <p className="sub small">크레딧 {x.credits} · 상품 {x.products} · 실제 주문 {x.orders} · 가입 {new Date(x.created_at).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" })}</p>
              </div>
            </div>
            <div className="grid2" style={{ marginTop: 8 }}>
              <form action={adminCreditsAction.bind(null, x.id)} className="inline">
                <input name="amount" inputMode="numeric" placeholder="크레딧 (빼려면 -)" aria-label={`${x.name} 크레딧`} style={{ maxWidth: 140 }} />
                <input name="reason" placeholder="사유 (예: 12/9 입금 1만원)" aria-label={`${x.name} 크레딧 사유`} />
                <button className="btn">반영</button>
              </form>
              <form action={adminPlanAction.bind(null, x.id)} className="inline">
                <select name="plan" defaultValue={x.plan} aria-label={`${x.name} 요금제`}>
                  {(Object.keys(PLANS) as PlanId[]).map((id) => <option key={id} value={id}>{PLANS[id].name}</option>)}
                </select>
                <button className="btn">요금제 바꾸기</button>
              </form>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
