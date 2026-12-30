import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { readBank } from "@/lib/marketers";
import { addMonth, isClosed, monthRows, settlements, today } from "@/lib/payouts";
import { MARKETER } from "@/lib/plans";
import { MonthNav, pickMonth } from "@/components/month-nav";
import { Flash, Top, won, type Search } from "@/components/ui";
import { closeMonthAction, issueMarketerAction, settlementPaidAction } from "./actions";

// 운영자: 마케터 링크 발급, 달별 성과, 정산 확정과 지급 표시.
export default async function AdminMarketers({ searchParams }: { searchParams: Search }) {
  await requireAdmin();
  const month = pickMonth((await searchParams).m);
  const [rows, closed, settled] = await Promise.all([monthRows(month), isClosed(month), settlements({ month })]);
  const done = new Map(settled.map((s) => [s.marketer_id, s]));
  const total = rows.reduce((n, r) => n + r.fee, 0);
  const opens = `${addMonth(month, 1)}-${MARKETER.closeDay}`;
  return (
    <>
      <Top title="마케터" back="/admin"><MonthNav month={month} path="/admin/marketers" /></Top>
      <Flash searchParams={searchParams} ok={{ closed: "정산을 확정했어요. 이체한 뒤 지급 완료를 눌러 주세요.", paid: "지급 완료로 표시했어요." }} />

      <div className="card">
        <p className="sub small">{closed ? "확정한 수수료" : "이번에 쌓인 수수료"} (부가세 뺀 매출 기준, 세금 떼기 전)</p>
        <p className="big">{won(closed ? settled.reduce((n, s) => n + s.fee_krw, 0) : total)}</p>
        {!closed && (today() >= opens
          ? <form action={closeMonthAction.bind(null, month)} className="actions"><button className="btn primary">{Number(month.slice(5))}월 정산 확정</button></form>
          : <p className="hint">환불을 확인한 뒤 {opens} 부터 확정할 수 있어요.</p>)}
      </div>

      {closed && settled.length > 0 && (
        <div className="sec"><h2>지급할 곳</h2><div className="panel">
          {settled.map((s) => {
            const bank = readBank(s.bank_enc);
            return (
              <div key={s.marketer_id} className="row">
                <span className="t">
                  <b>{s.name} · {won(s.payout_krw)}</b>
                  <small className="wrap">
                    {won(s.fee_krw)}{s.carried_krw ? ` + 넘어온 ${won(s.carried_krw)}` : ""}{s.tax_krw ? ` − 세금 ${won(s.tax_krw)}` : ""}
                    <br />{bank ? `${bank.bank} ${bank.account} ${bank.holder}` : "계좌를 아직 안 적었어요"}
                  </small>
                </span>
                {s.status === "confirmed"
                  ? <form action={settlementPaidAction.bind(null, s.marketer_id, month)}><button className="btn sm">지급 완료</button></form>
                  : <span className="dot green">{s.status === "paid" ? "지급함" : "다음 달로"}</span>}
              </div>
            );
          })}
        </div></div>
      )}

      <div className="sec"><h2>마케터별 성과 <small>{rows.length}명</small></h2>
        <div className="panel">
          {rows.length === 0 && <div className="sub">아래에서 첫 마케터 링크를 만들어 주세요.</div>}
          {rows.map((r) => closed ? { ...r, net: done.get(r.id)?.net_krw ?? 0, fee: done.get(r.id)?.fee_krw ?? 0, rate: done.get(r.id)?.rate ?? r.rate } : r).map((r) => (
            <Link key={r.id} className="row" href={`/admin/marketers/${r.id}?m=${month}`}>
              <span className="t"><b>{r.name} <span className="sub small">/r/{r.code}{!r.active && " · 멈춤"}</span></b>
                <small className="wrap">클릭 {r.clicks.toLocaleString("ko-KR")} · 가입 {r.signups} · 결제 {r.sellers} · 순매출 {won(r.net)}</small></span>
              <span className="v">{won(r.fee)}<small>{r.rate}%</small></span>
            </Link>
          ))}
        </div>
      </div>

      <form className="card sec" action={issueMarketerAction}>
        <h2>새 링크 발급</h2>
        <label htmlFor="name">마케터 이름</label><input id="name" name="name" maxLength={40} required />
        <label htmlFor="code">링크 끝 글자 (영어 소문자·숫자·-)</label>
        <input id="code" name="code" placeholder="minji" autoCapitalize="none" autoComplete="off" pattern="[a-z0-9\-]{3,20}" maxLength={20} required />
        <label htmlFor="rate">수수료율 % (비우면 기본 {[...MARKETER.tiers].reverse().map((t) => t.rate).join("·")}%)</label>
        <input id="rate" name="rate" inputMode="numeric" maxLength={2} placeholder="기본" />
        <label htmlFor="discount">셀러 할인율 % (이 링크·코드로 가입한 셀러의 첫 요금제 결제)</label>
        <input id="discount" name="discount" inputMode="numeric" maxLength={2} defaultValue={MARKETER.discount} />
        <div className="actions"><button className="btn primary">링크 만들기</button></div>
      </form>
    </>
  );
}
