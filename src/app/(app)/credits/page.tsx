import { requireSeller } from "@/lib/auth";
import { withSeller } from "@/lib/db";
import { balance, monthlyTopUp } from "@/lib/credits";
import { CREDIT_COST, CREDIT_WON, PLANS } from "@/lib/plans";
import { Top } from "@/components/ui";

export default async function Credits() {
  const s = await requireSeller();
  const { b, rows } = await withSeller(s.id, async (tx) => ({
    b: await monthlyTopUp(tx, s.id, s.plan).then(() => balance(tx, s.id)),
    rows: await tx`select delta, reason, created_at from credit_ledger where delta <> 0 order by id desc limit 100`,
  }));
  return (
    <>
      <Top title="크레딧" back="/more" />
      <div className="card">
        <p className="sub small">남은 크레딧</p>
        <p className="big">{b}</p>
        <p className="sub small" style={{ marginTop: 8 }}>
          상세페이지 1개(1·2·3안)에 {CREDIT_COST.detailPage}, 연출 컷 1장에 {CREDIT_COST.shot} 크레딧을 써요. 말로 고치기와 AI 상담은 크레딧 없이 써요.
          {PLANS[s.plan].name} 요금제는 매달 {PLANS[s.plan].monthlyCredits} 크레딧을 드리고, 그달에 안 쓴 요금제 크레딧은 다음 달로 넘어가지 않아요. 충전한 크레딧은 그대로 남아요.
          충전은 1크레딧 {CREDIT_WON}원, 10,000원에 {10000 / CREDIT_WON} 크레딧이에요. 계좌이체로 받아요. 입금자명에 가입 이메일을 적어 주시면 확인 후 충전해 드려요. 만들다 실패하면 크레딧은 자동으로 돌려드려요.
        </p>
      </div>
      <div className="card">
        <h2>사용 내역</h2>
        <table>
          <thead><tr><th>날짜</th><th>내용</th><th className="num">크레딧</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="sub">{new Date(r.created_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" })}</td>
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
