import { requireSeller } from "@/lib/auth";
import { withSeller } from "@/lib/db";
import { balance } from "@/lib/credits";
import { CREDIT_COST } from "@/lib/plans";
import { Top } from "@/components/ui";

export default async function Credits() {
  const s = await requireSeller();
  const { b, rows } = await withSeller(s.id, async (tx) => ({
    b: await balance(tx, s.id),
    rows: await tx`select delta, reason, created_at from credit_ledger order by id desc limit 100`,
  }));
  return (
    <>
      <Top title="크레딧" back="/more" />
      <div className="card">
        <p className="sub small">남은 크레딧</p>
        <p className="big">{b}</p>
        <p className="sub small" style={{ marginTop: 8 }}>
          상세페이지 1개에 {CREDIT_COST.detailPage}, AI 상담 답 1번에 {CREDIT_COST.csAnswer} 크레딧을 써요. 충전은 계좌이체로 받아요. 입금자명에 가입 이메일을 적어 주시면 확인 후 충전해 드려요. 만들다 실패하면 크레딧은 자동으로 돌려드려요.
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
