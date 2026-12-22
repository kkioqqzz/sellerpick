import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { listSellersForAdmin } from "@/lib/admin";
import { PLANS, type PlanId } from "@/lib/plans";
import { discounted } from "@/lib/payouts";
import { askLabel, openRequests } from "@/lib/billing";
import { adminBillingAction, adminCreditsAction, adminPlanAction } from "../../actions";
import { Flash, Top, won, type Search } from "@/components/ui";

const day = (d: Date) => new Date(d).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" });

// 운영자 화면: 계좌이체를 확인한 뒤 크레딧을 넣거나 요금제를 바꾼다. ADMIN_EMAILS 에 있는 계정만 열린다.
export default async function Admin({ searchParams }: { searchParams: Search }) {
  await requireAdmin();
  const [sellers, asks] = await Promise.all([listSellersForAdmin(), openRequests()]);
  return (
    <>
      <Top title={`운영 · 셀러 ${sellers.length}명`} back="/more" />
      <p className="hint" style={{ margin: "-12px 0 12px" }}>입금을 확인한 뒤 크레딧을 넣거나 요금제를 켜요. 같은 요금제를 또 넣으면 남은 기간 뒤로 이어져요. 입금액을 적으면 입금 내역에 남고 마케터 수익금에 잡혀요. 선물로 줄 때는 비워 두세요.</p>
      <div className="panel">
        <Link className="row" href="/admin/marketers"><span className="t"><b>마케터</b><small>링크 발급, 성과, 달마다 정산</small></span></Link>
        <Link className="row" href="/admin/payments"><span className="t"><b>입금 내역</b><small>받은 돈과 환불 기록</small></span></Link>
      </div>
      <Flash searchParams={searchParams} ok={{ granted: "크레딧을 반영했어요.", planned: "요금제를 바꿨어요.", confirmed: "입금을 확인하고 켰어요.", rejected: "신청을 지웠어요." }} />
      {asks.length > 0 && (
        <div className="sec">
          <h2>입금 확인 <small>{asks.length}건</small></h2>
          <div className="panel">
            {asks.map((r) => (
              <div key={r.id} className="row" style={{ flexWrap: "wrap" }}>
                <span className="t"><b>{r.depositor} · {won(r.amount_krw)}</b><small className="wrap">{askLabel(r)} · {r.name} ({r.email}) · {day(r.created_at)} 신청</small></span>
                <form action={adminBillingAction.bind(null, r.id, true)}><button className="btn sm primary">입금 확인</button></form>
                <form action={adminBillingAction.bind(null, r.id, false)}><button className="btn sm">지우기</button></form>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="panel">
        {sellers.map((x) => (
          <div key={x.id}>
            <div className="row">
              <span className="t">
                <b>{x.name} <span className="sub small">{x.email}</span></b>
                <small>{PLANS[x.plan].name}{x.plan_until && ` ${day(x.plan_until)}까지`} · 크레딧 {x.credits} · 상품 {x.products} · 실제 주문 {x.orders} · 가입 {day(x.created_at)}</small>
              </span>
            </div>
            {x.discount > 0 && <p className="small" style={{ color: "var(--brand-text)" }}>추천 코드 첫 결제 {x.discount}% 할인: 스탠다드 {won(discounted(PLANS.standard.priceKrw, x.discount))} · 프로 {won(discounted(PLANS.pro.priceKrw, x.discount))}</p>}
            <div style={{ marginTop: 12, display: "grid", gap: 8 }}>
              <form action={adminCreditsAction.bind(null, x.id)} className="inline">
                <input name="amount" inputMode="numeric" placeholder="크레딧 (빼려면 -)" aria-label={`${x.name} 크레딧`} style={{ maxWidth: 140 }} />
                <input name="won" inputMode="numeric" placeholder="입금액(원)" aria-label={`${x.name} 크레딧 입금액`} />
                <input name="reason" placeholder="사유 (예: 12/9 입금 1만원)" aria-label={`${x.name} 크레딧 사유`} />
                <button className="btn sm">반영</button>
              </form>
              <form action={adminPlanAction.bind(null, x.id)} className="inline">
                <select name="plan" style={{ width: "auto" }} defaultValue={x.plan} aria-label={`${x.name} 요금제`}>
                  {(Object.keys(PLANS) as PlanId[]).map((id) => <option key={id} value={id}>{PLANS[id].name}</option>)}
                </select>
                <input name="months" inputMode="numeric" defaultValue={1} aria-label={`${x.name} 기간(개월)`} style={{ maxWidth: 56 }} />
                <span className="sub small">개월</span>
                <input name="won" inputMode="numeric" placeholder="입금액(원)" aria-label={`${x.name} 요금제 입금액`} />
                <button className="btn sm">반영</button>
              </form>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
