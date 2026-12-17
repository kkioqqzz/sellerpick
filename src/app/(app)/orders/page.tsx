import Link from "next/link";
import { requireSeller } from "@/lib/auth";
import { withSeller } from "@/lib/db";
import { listOrders, sheetGroups, type OrderRow, type SheetGroup } from "@/lib/orders";
import { hasFeature } from "@/lib/plans";
import {
  approveOrdersAction, cancelOrderAction, createTestOrderAction, mailSheetAction, markManualAction, retryPushAction, sellerTrackingAction, syncOrdersAction,
  trackingFileAction,
} from "../../actions";
import { CopyFields, CopySheet, DownloadSheet, FilePick, ShareSheet } from "@/components/sheet-buttons";
import { Flash, Top, won, type Search } from "@/components/ui";
import { I } from "@/components/icons";
import { TrackingForm, fmtTracking } from "@/components/tracking-form";

const when = (d: Date) => new Date(d).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

function Line({ o }: { o: OrderRow }) {
  return (
    <span className="t">
      <b>{o.goods_name}{o.is_test && <span className="sub small"> · 테스트</span>}</b>
      <small title={`${o.recipient_masked} · ${when(o.ordered_at)}`}>{o.spec} × {o.quantity} · {o.recipient_masked.split(" · ")[0]} · {o.supplier_name ?? "공급사 미정"} · {when(o.ordered_at)}</small>
    </span>
  );
}

/** 공급처 하나 = 카드 하나. 새 발주가 있으면 보내기, 다 보냈으면 송장 기다리는 중. */
function SheetCard({ g }: { g: SheetGroup }) {
  const href = `/suppliers/${g.id}/sheet`;
  return (
    <div className="sheet">
      <div className="row">
        <span className="t"><b>{g.name}</b>
          <small>{g.fresh ? `보낼 발주 ${g.fresh}건${g.waiting ? ` · 보낸 뒤 송장 대기 ${g.waiting}건` : ""}` : `보낸 발주 ${g.waiting}건 · 송장 기다리는 중`}</small></span>
        {g.fresh > 0 ? <span className="dot red">안 보냄</span> : <span className="dot blue">보냄</span>}
      </div>
      <div className="actions" style={{ marginTop: 12 }}>
        {g.fresh > 0
          ? <DownloadSheet href={href} label={`파일 받기 (${g.fresh}건)`} primary />
          : <DownloadSheet href={`${href}?all=1`} label="다시 받기" />}
        <CopySheet href={g.fresh ? `${href}?copy=1` : `${href}?copy=1&all=1`} />
        {g.contact_email && (
          <form action={mailSheetAction.bind(null, g.id, "/orders")}>
            <button className="btn sm" title={g.contact_email}><I name="mail" />{g.fresh ? "메일로 보내기" : "메일 다시 보내기"}</button>
          </form>
        )}
        <ShareSheet href={g.fresh ? href : `${href}?all=1`} name={g.name} />
      </div>
    </div>
  );
}

export default async function Orders({ searchParams }: { searchParams: Search }) {
  const s = await requireSeller();
  if (!hasFeature(s.plan, "orderSync")) {
    return (
      <>
        <Top title="주문·발주" />
        <div className="notice"><I name="lock" /><span><b>주문 수집과 발주는 스탠다드 요금제부터예요.</b><br />테무 주문을 가져와 승인 한 번으로 공급사에 넘기고, 송장을 테무에 올려 드려요. <Link href="/settings#plans">요금제 보기</Link></span></div>
      </>
    );
  }
  const q = await searchParams;
  const [orders, groups, [conn]] = await Promise.all([
    listOrders(s.id),
    sheetGroups(s.id),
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

  const freshCost = fresh.reduce((n, o) => n + (o.cost_krw ?? 0), 0);

  return (
    <>
      <Top title="주문·발주">
        {live
          ? <form action={syncOrdersAction}><button className="ib" aria-label="테무 주문 불러오기" title="테무 주문 불러오기"><I name="refresh" /></button></form>
          : <form action={createTestOrderAction}><button className="btn sm">테스트 주문 만들기</button></form>}
      </Top>
      <Flash searchParams={searchParams} ok={{
        synced: "테무 주문을 불러왔어요.", testOrder: "테스트 주문을 만들었어요. 승인해서 발주부터 송장까지 흐름을 확인해 보세요.",
        approved: "발주했어요. 아래 공급처별 발주서를 보내 주세요.", mailed: "발주서를 메일로 보냈어요.",
        filed: "송장 파일을 넣고 테무에 등록했어요.", copied: "복사했어요.", canceled: "주문을 취소했어요. 미리 지급한 돈은 공급사 화면에 환급 대기로 남아요.",
        tracked: "송장을 넣었어요.", pushed: "테무에 송장을 등록했어요.",
      }} />
      {!live && <p className="hint" style={{ margin: "-8px 0 12px" }}>테무 연결 전이라 테스트 모드예요. 테스트 주문의 송장은 테무로 보내지 않아요.</p>}

      {fresh.length ? (
        <form action={approveOrdersAction}>
          <div className="notice bad">
            <I name="alert" />
            <span><b>승인 대기 {fresh.length}건{freshCost > 0 && ` · ${won(freshCost)}`}</b><br />승인하면 공급사에 발주가 나가요. 승인 전에는 아무것도 보내지 않아요.</span>
          </div>
          <div className="panel">
            {fresh.map((o) => (
              <div key={o.id} className="row">
                <input type="checkbox" className="cb" name="orderId" value={o.id} defaultChecked={!!o.supplier_id} aria-label={`${o.goods_name} 발주`} />
                <Line o={o} />
                {!o.supplier_name && <Link className="dot red" href={o.product_id ? `/products/${o.product_id}` : "/products"}>공급사 미정</Link>}
                <button className="btn link small" formAction={markManualAction.bind(null, o.id)} title="테무에서 직접 처리한 주문은 다시 발주하지 않아요">직접 처리함</button>
                <button className="btn link small" formAction={cancelOrderAction.bind(null, o.id)}>취소</button>
              </div>
            ))}
          </div>
          <button className="btn primary block">체크한 주문 발주하기</button>
        </form>
      ) : <div className="notice"><I name="check" /><span>승인을 기다리는 새 주문이 없어요.</span></div>}

      {groups.length > 0 && (
        <div className="sec">
          <h2>공급처별 발주서 <small>{groups.reduce((n, g) => n + g.fresh, 0)}건 보낼 차례</small></h2>
          <div className="panel">{groups.map((g) => <SheetCard key={g.id} g={g} />)}</div>
          <form action={trackingFileAction.bind(null, "/orders")} className="upline">
            {q.pw && <input name="password" type="password" placeholder="엑셀 비밀번호" aria-label="엑셀 비밀번호" style={{ width: 130 }} />}
            <span className="t"><b>송장 파일 올리기</b><small className="wrap">공급처가 택배사·송장번호를 채워 보낸 파일을 그대로 올리면 테무까지 한 번에 등록해요. 엑셀·CSV·비밀번호 걸린 엑셀, 공급처 자체 양식도 돼요.</small></span>
            <FilePick label="파일 고르기" />
          </form>
        </div>
      )}

      {failed.length > 0 && (
        <div className="sec">
          <h2>테무 등록 실패 <small>{failed.length}건</small></h2>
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
                    {o.po_status === "shipped" ? <span className="dot blue">테무 등록 중</span>
                      : o.payout_id ? <span className="dot green">지급됨</span>
                      : o.pay_hold_reason ? <span className="dot red" title="자동 지급 보류">지급 보류</span>
                      : <span className="dot">발주함</span>}
                    {o.pay_hold_reason && !o.payout_id && <small>{o.pay_hold_reason}</small>}
                    {o.po_status === "sent" && <form action={cancelOrderAction.bind(null, o.id)}><button className="btn link small">주문 취소</button></form>}
                  </span>
                </div>
                {o.po_status === "sent" && <CopyFields orderId={o.id} />}
                <details style={{ marginTop: 6 }}>
                  <summary className="sub small" style={{ cursor: "pointer" }}>송장 직접 넣기</summary>
                  <div style={{ marginTop: 8 }}><TrackingForm action={sellerTrackingAction.bind(null, o.po_id!, "/orders")} carrier={o.carrier} tracking={o.tracking_number} /></div>
                </details>
              </div>
            ))}
          </div>
        ) : <p className="sub small">공급사에서 송장을 기다리는 주문이 없어요.</p>}
      </div>

      {done.length > 0 && (
        <div className="sec">
          <h2>테무 등록 완료</h2>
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
