import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSeller } from "@/lib/auth";
import { CONNECT_TYPES, getSupplier, linkUrl } from "@/lib/suppliers";
import { listPayouts, openPurchaseOrders } from "@/lib/orders";
import { markPaidAction, rotateLinkAction, sellerTrackingAction } from "../../../actions";
import { Flash, won, type Search } from "@/components/ui";
import { TrackingForm } from "@/components/tracking-form";

export default async function SupplierPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Search }) {
  const { id } = await params;
  const s = await requireSeller();
  const sup = /^[0-9a-f-]{36}$/i.test(id) ? await getSupplier(s.id, id) : null;
  if (!sup) notFound();
  const [open, payouts] = await Promise.all([openPurchaseOrders(s.id, id), listPayouts(s.id, id)]);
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
        paid: "지급 완료로 표시했어요.", tracked: "송장을 넣었어요.",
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
        <p className="sub small">송장을 받은 발주의 공급가 합계예요. 계좌이체를 한 뒤 지급 완료로 표시해 주세요.</p>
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
