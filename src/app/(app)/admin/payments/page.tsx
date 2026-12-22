import { requireAdmin } from "@/lib/auth";
import { netOf, recentPayments } from "@/lib/payouts";
import { Flash, Top, won, type Search } from "@/components/ui";
import { refundAction } from "../marketers/actions";

export default async function AdminPayments({ searchParams }: { searchParams: Search }) {
  await requireAdmin();
  const list = await recentPayments();
  return (
    <>
      <Top title="입금 내역" back="/admin" />
      <Flash searchParams={searchParams} ok={{ refunded: "환불을 기록했어요. 마케터 수익금에서도 빠져요." }} />
      <p className="hint" style={{ margin: "-12px 0 12px" }}>환불은 기록만 해요. 돈을 돌려주고 요금제나 크레딧을 되돌리는 건 따로 해 주세요.</p>
      <div className="panel">
        {list.length === 0 && <div className="sub">아직 없어요. 운영 화면에서 요금제나 크레딧을 넣을 때 입금액을 적으면 여기에 쌓여요.</div>}
        {list.map((p) => (
          <div key={p.id} className="row" style={{ flexWrap: "wrap" }}>
            <span className="t"><b>{p.seller ?? "탈퇴한 셀러"} · {won(p.amount_krw)}</b>
              <small className="wrap">{p.paid_on} · {p.kind === "plan" ? "요금제" : "크레딧"} · 부가세 빼면 {won(netOf(p.amount_krw))}{p.marketer && ` · 마케터 ${p.marketer}`}{p.refunded > 0 && ` · 환불 ${won(p.refunded)}`}</small></span>
            {p.refunded < p.amount_krw && (
              <form action={refundAction.bind(null, p.id)} className="inline">
                <input name="won" inputMode="numeric" defaultValue={p.amount_krw - p.refunded} aria-label="환불 금액" style={{ width: 110, minHeight: 36 }} />
                <button className="btn sm">환불</button>
              </form>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
