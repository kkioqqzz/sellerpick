import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSeller } from "@/lib/auth";
import { CONNECT_TYPES, getSupplier, linkUrl } from "@/lib/suppliers";
import { listClaims, listPayouts, openPurchaseOrders } from "@/lib/orders";
import { hasFeature } from "@/lib/plans";
import {
  addDepositAction, markPaidAction, resolveClaimAction, rotateLinkAction, sellerTrackingAction, setTrustedAction,
} from "../../../actions";
import { Flash, won, type Search } from "@/components/ui";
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
      <div className="head"><div>
        <p className="sub small"><Link href="/suppliers">공급사</Link> ›</p>
        <h1>{sup.name}</h1>
        <p className="sub">{CONNECT_TYPES[sup.connect_type]}{sup.contact_email && ` · ${sup.contact_email}`}{sup.memo && ` · ${sup.memo}`}</p>
      </div></div>
      <Flash searchParams={searchParams} ok={{
        created: "공급사를 추가했어요. 아래 전용 링크를 공급사에 보내 주세요.", rotated: "링크를 새로 만들었어요. 예전 링크는 이제 안 열려요.",
        paid: "지급 완료로 표시했어요.", tracked: "송장을 넣었어요.", trusted: "바꿨어요.", deposited: "예치금을 기록했어요.",
        resolved: "환급을 정리했어요.",
      }} />

      <div className="card">
        <h2>공급사 전용 링크</h2>
        <p className="sub small">공급사는 로그인 없이 이 링크에서 발주를 보고 송장을 넣어요. 링크가 새면 새로 만들어 주세요.</p>
        <input readOnly value={link ?? ""} aria-label="공급사 전용 링크" style={{ marginTop: 8 }} />
        <div className="actions">
          <form action={rotateLinkAction.bind(null, sup.id)}><button className="btn">링크 새로 만들기</button></form>
          {open.length > 0 && <a className="btn" href={`/suppliers/${sup.id}/sheet`}>발주서 내려받기 ({open.length}건)</a>}
        </div>
      </div>

      <div className="card">
        <h2>지급</h2>
        <p className="sub small">
          송장을 받은 발주의 공급가 합계예요. 계좌이체를 한 뒤 지급 완료로 표시해 주세요.
          {sup.claims_krw > 0 && ` 환급 대기 ${won(sup.claims_krw)}은 지급 완료를 누를 때 뺄 수 있는 만큼 빼요.`}
        </p>
        <p className="big" style={{ margin: "8px 0" }}>{won(sup.unpaid_krw)}</p>
        {sup.unpaid_krw > 0 && (
          <form action={markPaidAction.bind(null, sup.id)} className="inline">
            <input name="memo" placeholder="메모 (예: 12/9 국민은행 이체)" aria-label="지급 메모" />
            <button className="btn primary">지급 완료로 표시</button>
          </form>
        )}
        {payouts.length > 0 && (
          <table style={{ marginTop: 16 }}>
            <thead><tr><th>날짜</th><th>메모</th><th className="num">금액</th></tr></thead>
            <tbody>{payouts.map((p) => (
              <tr key={p.id}><td className="sub">{new Date(p.paid_at).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" })}</td><td>{p.memo}</td><td className="num">{won(p.amount_krw)}</td></tr>
            ))}</tbody>
          </table>
        )}
      </div>

      {claims.length > 0 && (
        <>
          <h2>환급 대기 {claims.length}</h2>
          <p className="sub small" style={{ marginBottom: 8 }}>먼저 지급했는데 취소된 발주예요. 돌려받으면 정리해 주세요. 정리 전엔 다음 지급에서 자동으로 빼요.</p>
          <div className="panel">
            {claims.map((c) => (
              <div key={c.id} className="row">
                <div className="grow"><p className="title">{c.goods_name}</p><p className="sub small">{c.temu_order_sn}</p></div>
                <span className="num">{won(c.amount_krw)}</span>
                <form action={resolveClaimAction.bind(null, sup.id, c.id, "refunded")}><button className="btn">계좌로 받음</button></form>
                <form action={resolveClaimAction.bind(null, sup.id, c.id, "deposit")}><button className="btn">예치금으로</button></form>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="card">
        <h2>믿고 맡기기 {pro ? "" : <span className="sub small">· 프로 요금제</span>}</h2>
        <p className="sub small">
          켜면 자동화 설정에 따라 이 공급사 주문은 승인 없이 바로 발주하고, 예치금에서 한도 안으로 지급해요.
          송장까지 끝난 발주가 한 건 이상 있어야 켤 수 있어요.
        </p>
        <div className="row" style={{ marginTop: 12 }}>
          <span className={`grow dot ${sup.trusted ? "green" : ""}`}>{sup.trusted ? "믿고 맡기는 중" : "승인 후 발주"}</span>
          <form action={setTrustedAction.bind(null, sup.id, !sup.trusted)}><button className="btn" disabled={!pro && !sup.trusted}>{sup.trusted ? "다시 승인 받기" : "믿고 맡기기"}</button></form>
        </div>
        <p className="sub small" style={{ marginTop: 16 }}>예치금 잔액</p>
        <p className="big" style={{ margin: "4px 0 8px" }}>{won(sup.deposit_krw)}</p>
        <form action={addDepositAction.bind(null, sup.id)} className="inline">
          <input name="amount" inputMode="numeric" placeholder="보낸 금액" aria-label="예치금 금액" />
          <input name="memo" placeholder="메모 (예: 12/9 선입금)" aria-label="예치금 메모" />
          <button className="btn">예치금 기록</button>
        </form>
      </div>

      {waiting.length > 0 && (
        <>
          <h2>송장 대기 {waiting.length}</h2>
          <p className="sub small" style={{ marginBottom: 8 }}>공급사가 메일·전화로 송장을 알려 주면 여기서 대신 넣어도 돼요.</p>
          <div className="panel">
            {waiting.map((o) => (
              <div key={o.id}>
                <p className="title">{o.goods_name} <span className="sub small">{o.spec} × {o.quantity} · {o.temu_order_sn}</span></p>
                <div style={{ marginTop: 8 }}><TrackingForm action={sellerTrackingAction.bind(null, o.id, `/suppliers/${sup.id}`)} /></div>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
