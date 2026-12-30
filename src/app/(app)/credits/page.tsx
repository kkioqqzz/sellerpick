import { requireSeller } from "@/lib/auth";
import { withSeller } from "@/lib/db";
import { balance, monthlyTopUp } from "@/lib/credits";
import { CREDIT_COST, CREDIT_WON, PLANS } from "@/lib/plans";
import { Flash, Top, won, type Search } from "@/components/ui";
import { PendingBilling } from "@/components/billing";
import { CREDIT_PACKS } from "@/lib/billing";
import { creditRequestAction } from "../../actions";

export default async function Credits({ searchParams }: { searchParams: Search }) {
  const s = await requireSeller();
  const { b, rows } = await withSeller(s.id, async (tx) => ({
    b: await monthlyTopUp(tx, s.id, s.plan).then(() => balance(tx, s.id)),
    rows: await tx`select delta, reason, created_at from credit_ledger where delta <> 0 order by id desc limit 100`,
  }));
  return (
    <>
      <Top title="크레딧" back="/more" />
      <Flash searchParams={searchParams} ok={{ asked: "신청했어요. 아래 계좌로 보내 주시면 확인하고 켜 드려요." }} />
      <PendingBilling sellerId={s.id} back="/credits" />
      <div className="card">
        <p className="sub small">남은 크레딧</p>
        <p className="big">{b}</p>
        <p className="sub small" style={{ marginTop: 8 }}>
          상세페이지 1개(1·2·3안)에 {CREDIT_COST.detailPage}, 연출 컷 1장에 {CREDIT_COST.shot} 크레딧을 써요. 말로 고치기와 AI 상담은 크레딧 없이 써요.{" "}
          {PLANS[s.plan].name} 요금제는 {s.plan === "free" ? "매달 1일" : "결제한 날부터 한 달마다"} {PLANS[s.plan].monthlyCredits} 크레딧을 드리고, 안 쓴 요금제 크레딧은 다음 달로 넘어가지 않아요. 충전한 크레딧은 그대로 남아요.
          만들다 실패하면 크레딧은 자동으로 돌려드려요.
        </p>
      </div>
      <form className="card" action={creditRequestAction}>
        <h2>충전하기</h2>
        <div className="picks">
          {CREDIT_PACKS.map((c, i) => <label key={c}><input type="radio" name="credits" value={c} defaultChecked={i === 0} required /><span><b>{c} 크레딧</b><small>{won(c * CREDIT_WON)}</small></span></label>)}
        </div>
        <label htmlFor="depositor">입금자 이름</label>
        <input id="depositor" name="depositor" autoComplete="name" maxLength={30} required />
        <button className="btn primary block" style={{ marginTop: 16 }} disabled={!process.env.BANK_ACCOUNT}>{process.env.BANK_ACCOUNT ? "계좌이체로 신청" : "입금 계좌 준비 중"}</button>
        <p className="hint">부가세가 들어 있는 금액이에요. 쓴 크레딧은 환불되지 않고, 7일이 지나면 남은 금액의 10%(만 원 아래는 1,000원)를 빼고 환불해요. 무료 크레딧으로 먼저 써 보세요. <a href="/refund">환불 규정</a></p>
      </form>
      <div className="card">
        <h2>사용 내역</h2>
        <table>
          <thead><tr><th>날짜</th><th>내용</th><th className="num">크레딧</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="sub">{new Date(r.created_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
                <td>{r.reason}</td>
                <td className="num">{r.delta > 0 ? `+${r.delta}` : r.delta}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
