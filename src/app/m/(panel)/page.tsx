import { journeys, requireMarketer } from "@/lib/marketers";
import { isClosed, monthRows, settlements, sourceStats } from "@/lib/payouts";
import { MARKETER } from "@/lib/plans";
import { CopyButton } from "@/components/copy";
import { JourneyLine } from "@/components/journey";
import { MonthNav, pickMonth } from "@/components/month-nav";
import { SourceTable } from "@/components/source-table";
import { won, type Search } from "@/components/ui";

const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : "-");
const NOTICE = "이 게시물의 링크로 결제가 일어나면 셀러픽에서 수수료를 받습니다.";

export default async function MarketerHome({ searchParams }: { searchParams: Search }) {
  const m = await requireMarketer();
  const month = pickMonth((await searchParams).m);
  const [[live], sources, closed, past, people] = await Promise.all([monthRows(month, m.id), sourceStats(m.id, month), isClosed(month), settlements({ marketerId: m.id, month }), journeys(m.id)]);
  // 확정한 달은 나중에 제외·환불이 생겨도 확정한 금액을 보여 준다.
  const st = past[0];
  const r = !closed ? live : { ...live, net: st?.net_krw ?? 0, rate: st?.rate ?? live.rate, fee: st?.fee_krw ?? 0, carried: st?.carried_krw ?? 0 };
  const link = `${process.env.APP_URL ?? ""}/r/${m.code}`;
  const counted = people.filter((j) => !j.excluded);
  const next = m.fixed_rate == null ? [...MARKETER.tiers].reverse().find((t) => t.from > r.sellers && t.rate > r.rate) : undefined;
  return (
    <>
      <div className="hd"><h1>{m.name}님의 성과</h1><MonthNav month={month} path="/m" /></div>
      <div className="tiles">
        <section className="card money">
          <p>{closed ? "확정된 수익금" : "예상 수익금"} (세금 떼기 전)</p>
          <p className="amt">{won(r.fee)}</p>
          <dl>
            <div><dt>순매출</dt><dd>{won(r.net)}</dd></div>
            <div><dt>수수료율</dt><dd>{r.rate}%</dd></div>
            {r.carried !== 0 && <div><dt>지난달에서 넘어온 금액</dt><dd>{won(r.carried)}</dd></div>}
          </dl>
          {!closed && next && <p style={{ marginTop: 12 }}>결제한 셀러가 {next.from - r.sellers}명 더 있으면 {next.rate}%로 올라가요.</p>}
        </section>

        <section className="card">
          <h2>내 링크</h2>
          <input className="link" readOnly value={link} aria-label="내 링크" />
          <CopyButton text={link} label="링크 복사" className="btn primary" />
          <p className="hint">링크를 못 누르는 곳에서는 가입할 때 추천 코드 <b>{m.code}</b>를 적게 해 주세요.</p>
          {m.discount_pct > 0 && <p className="tip">내 링크나 코드로 가입한 셀러는 첫 요금제 결제를 {m.discount_pct}% 할인받아요.</p>}
        </section>

        <section className="card">
          <h2>단계별 인원</h2>
          <div className="steps">
            <div><span>링크 클릭</span><b>{r.clicks.toLocaleString("ko-KR")}</b></div>
            <div><span>가입</span><small>클릭의 {pct(r.signups, r.clicks)}</small><b>{r.signups}</b></div>
            <div><span>결제한 셀러</span><small>가입의 {pct(r.sellers, r.signups)}</small><b>{r.sellers}</b></div>
          </div>
          <p className="hint">결제한 셀러에는 지난달에 가입해 이번 달에도 결제한 분이 들어가요.</p>
        </section>

        <section className="card">
          <h2>SNS별 비교</h2>
          <SourceTable rows={sources} />
        </section>

        <section className="card wide">
          <h2>사람별 진행</h2>
          {counted.length === 0 && <p className="sub">아직 가입한 사람이 없어요.</p>}
          {[counted.slice(0, 10), counted.slice(10)].map((list, i) => {
            const rows = list.map((j) => <div key={j.seller_id} className="row"><span className="t"><b>손님 {j.no}</b><JourneyLine j={j} /></span></div>);
            return i ? list.length > 0 && <details key={i}><summary>{list.length}명 더 보기</summary>{rows}</details> : rows;
          })}
        </section>

        <section className="card wide">
          <h2>지켜 주세요</h2>
          <ul className="rules">
            <li>게시물 제목이나 첫 부분에 광고 표시를 넣어 주세요. <CopyButton text={NOTICE} label="표시 문구 복사" className="btn link small" /></li>
            <li>링크를 누르고 {MARKETER.cookieDays}일 안에 가입해야 잡히고, 여러 링크를 눌렀으면 마지막 링크로 잡혀요.</li>
            <li>수수료는 셀러가 할인받고 실제로 낸 돈에서 부가세와 환불을 뺀 금액 기준이고, 셀러의 첫 결제부터 {MARKETER.months}개월 동안 드려요.</li>
            <li>본인·가족 계정과 거짓 가입은 정산에서 빠져요.</li>
          </ul>
        </section>
      </div>
    </>
  );
}
