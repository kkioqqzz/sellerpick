import { marketerById, readBank, requireMarketer } from "@/lib/marketers";
import { addMonth, settlements } from "@/lib/payouts";
import { MARKETER } from "@/lib/plans";
import { Flash, won, type Search } from "@/components/ui";
import { saveBankAction } from "../../actions";

const day = (d: Date) => new Date(d).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" });

export default async function Payouts({ searchParams }: { searchParams: Search }) {
  const m = await requireMarketer();
  const [me, list] = await Promise.all([marketerById(m.id), settlements({ marketerId: m.id })]);
  const bank = readBank(me!.bank_enc);
  return (
    <>
      <div className="hd"><h1>지급 내역</h1></div>
      <Flash searchParams={searchParams} ok={{ saved: "계좌를 저장했어요." }} />
      <div className="tiles">
        <section className="card wide">
          {list.length === 0 ? <p className="sub">아직 확정된 정산이 없어요. 한 달 치를 모아 다음 달 {MARKETER.closeDay}일부터 확정하고 {MARKETER.payDay}일에 입금해요.</p> : (
            <div className="tw"><table>
              <thead><tr><th>달</th><th>입금액</th><th>상태</th><th>수익금</th><th>넘어온 금액</th><th>세금</th><th>순매출</th><th>수수료율</th><th>결제 셀러</th></tr></thead>
              <tbody>
                {list.map((s) => (
                  <tr key={s.month}>
                    <td>{s.month}</td><td><b>{won(s.payout_krw)}</b></td>
                    <td>{s.status === "paid" ? `${day(s.paid_at!)} 입금` : s.status === "carried" ? "다음 달로 넘김" : `${addMonth(s.month, 1).slice(5)}월 ${MARKETER.payDay}일 예정`}</td>
                    <td>{won(s.fee_krw)}</td><td>{s.carried_krw ? won(s.carried_krw) : "-"}</td><td>{s.tax_krw ? `-${won(s.tax_krw)}` : "-"}</td>
                    <td>{won(s.net_krw)}</td><td>{s.rate}%</td><td>{s.sellers}명</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </section>
        <section className="card">
          <h2>받을 계좌</h2>
          <form action={saveBankAction}>
            <label htmlFor="bank">은행</label><input id="bank" name="bank" defaultValue={bank?.bank} maxLength={20} required />
            <label htmlFor="account">계좌번호</label><input id="account" name="account" defaultValue={bank?.account} inputMode="numeric" maxLength={25} required />
            <label htmlFor="holder">예금주</label><input id="holder" name="holder" defaultValue={bank?.holder} maxLength={30} required />
            <button className="btn primary" style={{ marginTop: 20 }}>계좌 저장</button>
          </form>
        </section>
        <section className="card">
          <h2>지급 규칙</h2>
          <ul className="rules">
            <li>한 달 치를 모아 다음 달 {MARKETER.payDay}일에 입금해요.</li>
            <li>{won(MARKETER.minPayout)}이 안 되면 다음 달로 넘겨요.</li>
            <li>세금 2.2%를 떼고 보내드려요.</li>
            <li>지급한 뒤 환불되면 그때 드린 수수료만큼 다음 정산에서 빼요.</li>
          </ul>
        </section>
      </div>
    </>
  );
}
