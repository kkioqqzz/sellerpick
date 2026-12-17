import Link from "next/link";
import { requireSeller } from "@/lib/auth";
import { withSeller } from "@/lib/db";
import { listOrders, shipUrgency, type OrderRow } from "@/lib/orders";
import { hasFeature } from "@/lib/plans";
import { PLATFORMS } from "@/lib/markets";
import { listProducts } from "@/lib/products";
import { approveOrdersAction, cancelOrderAction, linkProductAction, createTestOrderAction, markManualAction, retryPushAction, sellerTrackingAction, syncOrdersAction } from "../../actions";
import { Flash, Top, won, type Search } from "@/components/ui";
import { I } from "@/components/icons";
import { TrackingForm, fmtTracking } from "@/components/tracking-form";

const when = (d: Date) => new Date(d).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

const shipDay = (d: Date) => new Date(d).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit" });

/** 테무 발송 기한 표시: 지났으면 빨강, 24시간 안이면 주의. */
function Due({ o }: { o: OrderRow }) {
  const u = shipUrgency(o);
  if (!u) return null;
  return <b style={{ color: u === "late" ? "var(--red)" : "var(--sky)" }}>{u === "late" ? "발송 기한 지남" : `${shipDay(o.ship_by)}까지 발송`}</b>;
}

function Line({ o }: { o: OrderRow }) {
  return (
    <span className="t">
      <b>{o.goods_name}{o.is_test && <span className="sub small"> · 테스트</span>}</b>
      <small title={`${o.recipient_masked} · ${when(o.ordered_at)}`}><Due o={o} />{PLATFORMS[o.platform]} · {o.spec} × {o.quantity} · {o.recipient_masked.split(" · ")[0]} · {o.supplier_name ?? "공급사 미정"} · {when(o.ordered_at)}</small>
    </span>
  );
}

export default async function Orders({ searchParams }: { searchParams: Search }) {
  const s = await requireSeller();
  if (!hasFeature(s.plan, "orderSync")) {
    return (
      <>
        <Top title="주문·발주" />
        <div className="notice"><I name="lock" /><span><b>주문 수집과 발주는 스탠다드 요금제부터예요.</b><br />테무·쿠팡·스마트스토어 주문을 가져와 승인 한 번으로 공급사에 넘기고, 송장을 판매처에 올려 드려요. <Link href="/settings#plans">요금제 보기</Link></span></div>
      </>
    );
  }
  const [orders, conns, products] = await Promise.all([
    listOrders(s.id),
    withSeller(s.id, (tx) => tx`select platform from store_connections where not test_mode`),
    listProducts(s.id),
  ]);
  const live = conns.length > 0;
  const byDue = (a: OrderRow, b: OrderRow) => +new Date(a.ship_by) - +new Date(b.ship_by);
  const fresh = orders.filter((o) => o.status === "new").sort(byDue);
  const waiting = orders.filter((o) => o.po_status === "sent").sort(byDue);
  const failed = orders.filter((o) => o.po_status === "push_failed");
  const shipped = orders.filter((o) => o.po_status === "shipped");
  const done = orders.filter((o) => o.po_status === "pushed").slice(0, 20);
  const manual = orders.filter((o) => o.status === "manual").length;
  const canceled = orders.filter((o) => o.status === "canceled").length;

  const freshCost = fresh.reduce((n, o) => n + (o.cost_krw ?? 0), 0);

  return (
    <>
      <Top title="주문·발주">
        {live
          ? <form action={syncOrdersAction}><button className="ib" aria-label="주문 불러오기" title={`${conns.map((c) => PLATFORMS[c.platform as keyof typeof PLATFORMS]).join("·")} 주문 불러오기`}><I name="refresh" /></button></form>
          : <form action={createTestOrderAction}><button className="btn sm">테스트 주문 만들기</button></form>}
      </Top>
      <Flash searchParams={searchParams} ok={{
        synced: "판매처 주문을 불러왔어요.", linked: "상품을 이었어요. 같은 판매처 상품의 다음 주문부터는 자동으로 공급사가 붙어요.", testOrder: "테스트 주문을 만들었어요. 승인해서 발주부터 송장까지 흐름을 확인해 보세요.",
        approved: "공급사에 발주했어요. 송장이 들어오면 테무에 자동으로 올려요.", canceled: "주문을 취소했어요. 미리 지급한 돈은 공급사 화면에 환급 대기로 남아요.",
        tracked: "송장을 넣었어요.", pushed: "판매처에 송장을 등록했어요.",
      }} />
      {!live && <p className="hint" style={{ margin: "-8px 0 12px" }}>연결된 판매처가 없어 테스트 모드예요. 테스트 주문의 송장은 판매처로 보내지 않아요. <Link href="/settings">판매처 연결</Link></p>}

      {fresh.length ? (<>
        <form action={approveOrdersAction}>
          <div className="notice bad">
            <I name="alert" />
            <span><b>승인 대기 {fresh.length}건{freshCost > 0 && ` · ${won(freshCost)}`}</b><br />승인하면 공급사에 발주가 나가요. 승인 전에는 아무것도 보내지 않아요.</span>
          </div>
          <div className="panel">
            {fresh.map((o) => (<div key={o.id}>
              <div className="row">
                <input type="checkbox" className="cb" name="orderId" value={o.id} defaultChecked={!!o.supplier_id} aria-label={`${o.goods_name} 발주`} />
                <Line o={o} />
                {!o.supplier_name && o.product_id && <Link className="dot red" href={`/products/${o.product_id}`}>공급사 미정</Link>}
                <button className="btn link small" formAction={markManualAction.bind(null, o.id)} title="판매처에서 직접 처리한 주문은 다시 발주하지 않아요">직접 처리함</button>
                <button className="btn link small" formAction={cancelOrderAction.bind(null, o.id)}>취소</button>
              </div>
              {!o.product_id && (
                <div className="inline" style={{ margin: "0 0 12px 36px" }}>
                  <select name="productId" form={`link-${o.id}`} aria-label={`${o.goods_name}에 이을 셀러픽 상품`} defaultValue="" style={{ flex: 1 }}>
                    <option value="" disabled>{PLATFORMS[o.platform]} 상품 → 셀러픽 상품 고르기</option>
                    {products.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                  </select>
                  <button className="btn sm" form={`link-${o.id}`}>잇기</button>
                </div>
              )}
            </div>))}
          </div>
          <button className="btn primary block">체크한 주문 발주하기</button>
        </form>
        {fresh.filter((o) => !o.product_id).map((o) => <form key={o.id} id={`link-${o.id}`} action={linkProductAction.bind(null, o.id)} hidden />)}
      </>) : <div className="notice"><I name="check" /><span>승인을 기다리는 새 주문이 없어요.</span></div>}

      {failed.length > 0 && (
        <div className="sec">
          <h2>판매처 송장 등록 실패 <small>{failed.length}건</small></h2>
          <div className="panel">
            {failed.map((o) => (
              <div key={o.id}>
                <div className="row"><Line o={o} /><span className="dot red">{o.push_error}</span>
                  <form action={retryPushAction.bind(null, o.po_id!)}><button className="btn sm">다시 등록</button></form></div>
                <div style={{ marginTop: 8 }}><TrackingForm action={sellerTrackingAction.bind(null, o.po_id!, "/orders")} carrier={o.carrier} tracking={o.tracking_number} /></div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="sec">
        <h2>송장 대기 <small>{waiting.length + shipped.length}건</small></h2>
        {waiting.length + shipped.length ? (
          <div className="panel">
            {[...shipped, ...waiting].map((o) => (
              <div key={o.id}>
                <div className="row">
                  <Line o={o} />
                  <span className="v">
                    {o.po_status === "shipped" ? <span className="dot blue">판매처 등록 중</span>
                      : o.payout_id ? <span className="dot green">지급됨</span>
                      : o.pay_hold_reason ? <span className="dot red" title="자동 지급 보류">지급 보류</span>
                      : <span className="dot">발주함</span>}
                    {o.pay_hold_reason && !o.payout_id && <small>{o.pay_hold_reason}</small>}
                    {o.po_status === "sent" && <form action={cancelOrderAction.bind(null, o.id)}><button className="btn link small">주문 취소</button></form>}
                  </span>
                </div>
                <div style={{ marginTop: 8 }}><TrackingForm action={sellerTrackingAction.bind(null, o.po_id!, "/orders")} carrier={o.carrier} tracking={o.tracking_number} /></div>
              </div>
            ))}
          </div>
        ) : <p className="sub small">공급사에서 송장을 기다리는 주문이 없어요.</p>}
      </div>

      {done.length > 0 && (
        <div className="sec">
          <h2>판매처 송장 등록 완료</h2>
          <div className="panel">
            {done.map((o) => (
              <div key={o.id} className="row"><Line o={o} /><span className="v"><span className="dot green">{o.carrier}</span><small>{fmtTracking(o.tracking_number ?? "")}</small></span></div>
            ))}
          </div>
        </div>
      )}
      {(manual > 0 || canceled > 0) && <p className="hint">직접 처리한 주문 {manual}건, 취소된 주문 {canceled}건은 목록에서 뺐어요.</p>}
    </>
  );
}
