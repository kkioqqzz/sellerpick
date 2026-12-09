import Link from "next/link";
import { requireSeller } from "@/lib/auth";
import { withSeller } from "@/lib/db";
import { listOrders, type OrderRow } from "@/lib/orders";
import { hasFeature } from "@/lib/plans";
import { approveOrdersAction, cancelOrderAction, createTestOrderAction, markManualAction, retryPushAction, sellerTrackingAction, syncOrdersAction } from "../../actions";
import { Flash, type Search } from "@/components/ui";
import { TrackingForm, fmtTracking } from "@/components/tracking-form";

const when = (d: Date) => new Date(d).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

function Line({ o }: { o: OrderRow }) {
  return (
    <div className="grow">
      <p className="title">{o.goods_name}{o.is_test && <span className="sub small"> · 테스트</span>}</p>
      <p className="sub small">{o.spec} × {o.quantity} · {o.recipient_masked} · {when(o.ordered_at)}</p>
    </div>
  );
}

export default async function Orders({ searchParams }: { searchParams: Search }) {
  const s = await requireSeller();
  if (!hasFeature(s.plan, "orderSync")) {
    return (
      <>
        <div className="head"><div><h1>주문</h1></div></div>
        <div className="card">
          <h2>주문 수집과 발주는 스탠다드 요금제부터예요</h2>
          <p className="sub">테무 주문을 자동으로 가져와서, 승인 버튼 한 번으로 공급사에 넘기고, 송장을 테무에 올려 드려요. <Link href="/settings">요금제 보기</Link></p>
        </div>
      </>
    );
  }
  const [orders, [conn]] = await Promise.all([
    listOrders(s.id),
    withSeller(s.id, (tx) => tx`select test_mode from store_connections where seller_id = ${s.id} and platform = 'temu'`),
  ]);
  const live = conn && !conn.test_mode;
  const fresh = orders.filter((o) => o.status === "new");
  const waiting = orders.filter((o) => o.po_status === "sent");
  const failed = orders.filter((o) => o.po_status === "push_failed");
  const shipped = orders.filter((o) => o.po_status === "shipped");
  const done = orders.filter((o) => o.po_status === "pushed").slice(0, 20);
  const manual = orders.filter((o) => o.status === "manual").length;
  const canceled = orders.filter((o) => o.status === "canceled").length;

  return (
    <>
      <div className="head">
        <div><h1>주문</h1><p className="sub">승인하면 공급사에 발주가 가고, 송장이 들어오면 테무에 자동으로 올라가요</p></div>
        <div className="actions" style={{ marginTop: 0 }}>
          {live
            ? <form action={syncOrdersAction}><button className="btn">테무 주문 불러오기</button></form>
            : <form action={createTestOrderAction}><button className="btn">테스트 주문 만들기</button></form>}
        </div>
      </div>
      <Flash searchParams={searchParams} ok={{
        synced: "테무 주문을 불러왔어요.", testOrder: "테스트 주문을 만들었어요. 승인해서 발주부터 송장까지 흐름을 확인해 보세요.",
        approved: "공급사에 발주했어요. 송장이 들어오면 테무에 자동으로 올려요.", canceled: "주문을 취소했어요. 미리 지급한 돈은 공급사 화면에 환급 대기로 남아요.", tracked: "송장을 넣었어요.", pushed: "테무에 송장을 등록했어요.",
      }} />
      {!live && <div className="note">테무 연결 전이라 테스트 모드예요. 테스트 주문의 송장은 테무로 보내지 않아요.</div>}

      <h2>승인 대기 {fresh.length}</h2>
      {fresh.length ? (
        <form className="panel" action={approveOrdersAction}>
          {fresh.map((o) => (
            <div key={o.id} className="row">
              <input type="checkbox" name="orderId" value={o.id} defaultChecked={!!o.supplier_id} aria-label={`${o.goods_name} 발주`} style={{ width: 18, height: 18, accentColor: "var(--brand)" }} />
              <Line o={o} />
              {o.supplier_name ? <span className="dot">{o.supplier_name}</span>
                : <Link className="dot red" href={o.product_id ? `/products/${o.product_id}` : "/products"}>공급사 미정</Link>}
              <button className="btn link small" formAction={markManualAction.bind(null, o.id)} title="테무에서 직접 처리한 주문은 다시 발주하지 않아요">직접 처리함</button>
              <button className="btn link small" formAction={cancelOrderAction.bind(null, o.id)}>취소</button>
            </div>
          ))}
          <div className="row"><span className="grow sub small">체크한 주문을 공급사별로 발주해요</span><button className="btn primary">선택한 주문 발주하기</button></div>
        </form>
      ) : <p className="sub" style={{ marginBottom: 16 }}>새 주문이 없어요.</p>}

      {failed.length > 0 && (
        <>
          <h2>테무 등록 실패 {failed.length}</h2>
          <div className="panel">
            {failed.map((o) => (
              <div key={o.id}>
                <div className="row"><Line o={o} /><span className="dot red">{o.push_error}</span>
                  <form action={retryPushAction.bind(null, o.po_id!)}><button className="btn">다시 등록</button></form></div>
                <div style={{ marginTop: 8 }}><TrackingForm action={sellerTrackingAction.bind(null, o.po_id!, "/orders")} carrier={o.carrier} tracking={o.tracking_number} /></div>
              </div>
            ))}
          </div>
        </>
      )}

      <h2>송장 대기 {waiting.length + shipped.length}</h2>
      {waiting.length + shipped.length ? (
        <div className="panel">
          {[...shipped, ...waiting].map((o) => (
            <div key={o.id}>
              <div className="row">
                <Line o={o} />
                {o.pay_hold_reason && !o.payout_id && <span className="dot red" title="자동 지급 보류">지급 보류: {o.pay_hold_reason}</span>}
                {o.payout_id && <span className="dot green">지급됨</span>}
                <span className={`dot ${o.po_status === "shipped" ? "blue" : ""}`}>{o.supplier_name}{o.po_status === "shipped" ? " · 등록 중" : ""}</span>
                {o.po_status === "sent" && <form action={cancelOrderAction.bind(null, o.id)}><button className="btn link small">취소</button></form>}
              </div>
              <div style={{ marginTop: 8 }}><TrackingForm action={sellerTrackingAction.bind(null, o.po_id!, "/orders")} carrier={o.carrier} tracking={o.tracking_number} /></div>
            </div>
          ))}
        </div>
      ) : <p className="sub" style={{ marginBottom: 16 }}>공급사에서 송장을 기다리는 주문이 없어요.</p>}

      {done.length > 0 && (
        <>
          <h2>테무 등록 완료</h2>
          <div className="panel">
            {done.map((o) => (
              <div key={o.id} className="row"><Line o={o} /><span className="dot green">{o.carrier} {fmtTracking(o.tracking_number ?? "")}</span></div>
            ))}
          </div>
        </>
      )}
      {(manual > 0 || canceled > 0) && <p className="sub small">직접 처리한 주문 {manual}건, 취소된 주문 {canceled}건은 목록에서 뺐어요.</p>}
    </>
  );
}
