import { notFound } from "next/navigation";
import { requireSeller } from "@/lib/auth";
import { CONNECT_TYPES, getSupplier, linkUrl } from "@/lib/suppliers";
import { listClaims, listPayouts, openPurchaseOrders } from "@/lib/orders";
import { hasFeature } from "@/lib/plans";
import {
  addDepositAction, markPaidAction, resolveClaimAction, rotateLinkAction, sellerTrackingAction, setTrustedAction,
} from "../../../actions";
import { Flash, Top, won, type Search } from "@/components/ui";
import { Toggle } from "@/components/app-frame";
import { I } from "@/components/icons";
import { TrackingForm } from "@/components/tracking-form";

export default async function SupplierPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Search }) {
  const { id } = await params;
  const s = await requireSeller();
  const sup = /^[0-9a-f-]{36}$/i.test(id) ? await getSupplier(s.id, id) : null;
  if (!sup) notFound();
  const [open, payouts, claims] = await Promise.all([openPurchaseOrders(s.id, id), listPayouts(s.id, id), listClaims(s.id, id)]);
  const pro = hasFeature(s.plan, "autoOrder");
  const waiting = open.filter((o) => o.status === "sent");
  const link = linkUrl(sup);

  return (
    <>
      <Top title={sup.name} back="/suppliers" />
      <p className="sub small" style={{ marginTop: -12, marginBottom: 12 }}>
        {CONNECT_TYPES[sup.connect_type]}{sup.contact_email && ` · ${sup.contact_email}`}{sup.memo && ` · ${sup.memo}`}
      </p>
      <Flash searchParams={searchParams} ok={{
        created: "공급사를 추가했어요. 아래 전용 링크를 공급사에 보내 주세요.", rotated: "링크를 새로 만들었어요. 예전 링크는 이제 안 열려요.",
        paid: "지급 완료로 표시했어요.", tracked: "송장을 넣었어요.", trusted: "바꿨어요.", deposited: "예치금을 기록했어요.",
        resolved: "환급을 정리했어요.",
      }} />

      <div className="minis">
        <div className="mini"><small>지급할 돈</small><b>{won(sup.unpaid_krw)}</b></div>
        <div className="mini"><small>예치금</small><b>{won(sup.deposit_krw)}</b></div>
        {sup.claims_krw > 0 && <div className="mini"><small>환급 대기</small><b className="bad">{won(sup.claims_krw)}</b></div>}
      </div>

      {claims.length > 0 && (
        <div className="sec">
          <h2>환급 대기 <small>{claims.length}건</small></h2>
          <div className="notice bad"><I name="refund" /><span>먼저 지급했는데 취소된 발주예요. 돌려받으면 정리해 주세요. 정리 전엔 다음 지급에서 뺄 수 있는 만큼 빼요.</span></div>
          <div className="panel">
            {claims.map((c) => (
              <div key={c.id}>
                <div className="row">
                  <span className="ic"><I name="refund" /></span>
                  <span className="t"><b>{c.goods_name}</b><small>{c.temu_order_sn}</small></span>
                  <span className="v">{won(c.amount_krw)}</span>
                </div>
                <div className="actions" style={{ marginTop: 8, paddingLeft: 52 }}>
                  <form action={resolveClaimAction.bind(null, sup.id, c.id, "refunded")}><button className="btn sm">계좌로 받음</button></form>
                  <form action={resolveClaimAction.bind(null, sup.id, c.id, "deposit")}><button className="btn sm">예치금으로 받음</button></form>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="sec">
        <h2>지급</h2>
        {sup.unpaid_krw > 0 ? (
          <form action={markPaidAction.bind(null, sup.id)}>
            <p className="sub small" style={{ marginBottom: 8 }}>송장을 받은 발주의 공급가 합계예요. 계좌이체를 한 뒤 지급 완료로 표시해 주세요.</p>
            <input name="memo" placeholder="메모 (예: 12/9 국민은행 이체)" aria-label="지급 메모" />
            <button className="btn primary block" style={{ marginTop: 12 }}>{won(sup.unpaid_krw)} 지급 완료로 표시</button>
          </form>
        ) : <p className="sub small">지금 지급할 돈이 없어요.</p>}
        {payouts.length > 0 && (
          <div className="panel" style={{ marginTop: 12 }}>
            {payouts.map((p) => (
              <div key={p.id} className="row">
                <span className="ic"><I name={p.method === "deposit" ? "wallet" : "bank"} /></span>
                <span className="t"><b>{p.memo || (p.method === "deposit" ? "예치금 지급" : "계좌이체")}</b>
                  <small>{new Date(p.paid_at).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" })}</small></span>
                <span className="v">{won(p.amount_krw)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="sec">
        <h2>믿고 맡기기 {!pro && <small>프로 요금제</small>}</h2>
        <div className="panel">
          <form action={setTrustedAction.bind(null, sup.id, !sup.trusted)} className="switch-card" style={{ padding: 20 }}>
            <span className="t"><b>{sup.trusted ? "믿고 맡기는 중" : "승인 후 발주"}</b>
              <small>켜면 자동화 설정에 따라 이 공급사 주문은 승인 없이 발주하고, 예치금에서 한도 안으로 지급해요. 송장까지 끝난 발주가 한 건 이상 있어야 켤 수 있어요.</small></span>
            <Toggle name="trusted" label="믿고 맡기기" defaultChecked={sup.trusted} autoSubmit disabled={!pro && !sup.trusted} />
          </form>
          <form action={addDepositAction.bind(null, sup.id)}>
            <label htmlFor="depAmount" style={{ marginTop: 4 }}>공급사에 미리 보낸 돈 (예치금)</label>
            <div className="inline">
              <input id="depAmount" name="amount" inputMode="numeric" placeholder="보낸 금액" />
              <input name="memo" placeholder="메모 (예: 12/9 선입금)" aria-label="예치금 메모" />
              <button className="btn">기록</button>
            </div>
          </form>
        </div>
      </div>

      <div className="sec">
        <h2>공급사 전용 링크</h2>
        <div className="panel">
          <div>
            <p className="sub small" style={{ marginBottom: 8 }}>공급사는 로그인 없이 이 링크에서 발주를 보고 송장을 넣어요. 링크가 새면 새로 만들어 주세요.</p>
            <input readOnly value={link ?? ""} aria-label="공급사 전용 링크" />
            <div className="actions" style={{ marginTop: 12 }}>
              <form action={rotateLinkAction.bind(null, sup.id)}><button className="btn sm">링크 새로 만들기</button></form>
              {open.length > 0 && <a className="btn sm" href={`/suppliers/${sup.id}/sheet`}>발주서 내려받기 ({open.length}건)</a>}
            </div>
          </div>
        </div>
      </div>

      {waiting.length > 0 && (
        <div className="sec">
          <h2>송장 대기 <small>{waiting.length}건</small></h2>
          <p className="hint" style={{ margin: "-4px 0 8px" }}>공급사가 메일·전화로 송장을 알려 주면 여기서 대신 넣어도 돼요.</p>
          <div className="panel">
            {waiting.map((o) => (
              <div key={o.id}>
                <div className="row"><span className="ic"><I name="box" /></span><span className="t"><b>{o.goods_name}</b><small>{o.spec} × {o.quantity} · {o.temu_order_sn}</small></span></div>
                <div style={{ marginTop: 8 }}><TrackingForm action={sellerTrackingAction.bind(null, o.id, `/suppliers/${sup.id}`)} /></div>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
