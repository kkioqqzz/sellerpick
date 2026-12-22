import Link from "next/link";
import { requireSeller } from "@/lib/auth";
import { kstDay } from "@/lib/market-base";
import { DEFAULT_FEE, marketFees, settleRows, sum } from "@/lib/settlement";
import { addMonth, isMonth } from "@/lib/payouts";
import { saveFeeAction } from "../../actions";
import { Flash, Top, won, type Search } from "@/components/ui";

const minus = (n: number) => (n ? `−${won(Math.abs(n))}` : won(0));

export default async function Settlement({ searchParams }: { searchParams: Search }) {
  const s = await requireSeller();
  const q = await searchParams, now = kstDay(new Date()).slice(0, 7);
  const month = isMonth(q.month) && q.month <= now ? q.month : now;
  const [rows, fees] = await Promise.all([settleRows(s.id, `${month}-01`, `${addMonth(month, 1)}-01`), marketFees(s.id)]);
  const t = sum(rows, fees);
  const markets = [...new Set(rows.map((r) => r.market))].map((m) => ({ m, ...sum(rows.filter((r) => r.market === m), fees) })).sort((a, b) => b.profit - a.profit);
  return (
    <>
      <Top title="정산" back="/" />
      <Flash searchParams={searchParams} ok={{ feeSaved: "수수료율을 바꿨어요." }} />
      <nav className="actions" style={{ margin: "0 0 12px" }} aria-label="달 고르기">
        {[0, -1, -2].map((n) => { const m = addMonth(now, n); return <Link key={m} className={`btn sm ${m === month ? "primary" : ""}`} aria-current={m === month ? "page" : undefined} href={`/settlement?month=${m}`}>{Number(m.slice(5))}월</Link>; })}
      </nav>
      <div className="card receipt">
        <p className="sub small">{Number(month.slice(5))}월에 들어온 주문 {t.orders}건 (취소 제외)</p>
        <div className="ln"><span>판매 금액</span><span>{won(t.sale)}</span></div>
        <div className="ln"><span>판매처 수수료</span><span>{minus(t.fee)}</span></div>
        <div className="ln"><span>공급가·배송비</span><span>{minus(t.cost)}</span></div>
        <div className="ln tot"><span>남은 돈</span><span>{t.profit < 0 ? minus(t.profit) : won(t.profit)}</span></div>
        <div className="ln"><span>마진율</span><span>{t.sale ? `${((t.profit / t.sale) * 100).toFixed(1)}%` : "-"}</span></div>
        <p className="hint">광고비와 세금은 들어 있지 않아요. 실제 정산액은 판매처 정산 화면에서 확인해 주세요.
          {t.guessed > 0 && ` ${t.guessed}건은 판매처가 금액을 안 알려 줘서 상품의 판매가로 어림했어요.`}
          {t.unknown > 0 && ` ${t.unknown}건은 공급가나 판매가가 비어 있어 남은 돈이 틀릴 수 있어요.`}</p>
      </div>

      {markets.length > 0 && (
        <div className="sec">
          <h2>판매처별 <small>수수료율은 직접 고칠 수 있어요</small></h2>
          <div className="panel">
            {markets.map((x) => (
              <div key={x.m}>
                <div className="row"><span className="t"><b>{x.m}</b><small>{x.orders}건 · 판매 {won(x.sale)}</small></span><span className="v">{x.profit < 0 ? minus(x.profit) : won(x.profit)}</span></div>
                <form action={saveFeeAction.bind(null, x.m, month)} className="inline" style={{ marginTop: 8, alignItems: "center" }}>
                  <span className="sub small">수수료 %</span>
                  <input name="pct" inputMode="decimal" defaultValue={fees[x.m] ?? DEFAULT_FEE} aria-label={`${x.m} 수수료율`} style={{ flex: "0 0 88px", minHeight: 40 }} />
                  <button className="btn sm">저장</button>
                </form>
              </div>
            ))}
          </div>
          <p className="hint">처음엔 {DEFAULT_FEE}%로 어림해요. 스마트스토어처럼 판매처가 정산 예정 금액을 알려 준 주문은 그 금액을 그대로 써요.</p>
        </div>
      )}
      {!rows.length && <div className="notice"><span>이 달에 들어온 주문이 없어요. 팔기 전에 얼마 남는지는 <Link href="/margin">마진 계산기</Link>로 볼 수 있어요.</span></div>}
    </>
  );
}
