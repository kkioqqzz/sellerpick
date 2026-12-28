import Link from "next/link";
import { requireSeller } from "@/lib/auth";
import { withSeller } from "@/lib/db";
import { CLAIMS, listAlerts, listOrders, marketName, sheetGroups, shipUrgency, type OrderRow, type SheetGroup } from "@/lib/orders";
import { hasFeature } from "@/lib/plans";
import { PLATFORMS } from "@/lib/markets";
import { DELAY_REASONS, kstDay } from "@/lib/market-base";
import { listProducts } from "@/lib/products";
import { trackingExports } from "@/lib/order-import";
import {
  cancelOrderAction, clearAlertAction, createTestOrderAction, delayOrderAction, dropClaimAction, finishClaimAction, openClaimAction, importOrdersAction, linkProductAction, mailSheetAction, markManualAction, retryPushAction, sellerTrackingAction, syncOrdersAction,
  notifySupplierAction, trackingFileAction, trackingTextAction,
} from "../../actions";
import { PasteTracking } from "@/components/paste-tracking";
import { alimtalkReady } from "@/lib/alimtalk";
import { CopyFields, CopySheet, DownloadSheet, FilePick, ShareSheet } from "@/components/sheet-buttons";
import { Flash, Top, won, type Search } from "@/components/ui";
import { I } from "@/components/icons";
import { TrackingForm, fmtTracking } from "@/components/tracking-form";

const when = (d: Date) => new Date(d).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

const shipDay = (d: Date) => new Date(d).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit" });

/** 판매처 발송 기한 표시: 지났으면 빨강, 24시간 안이면 주의. */
function Due({ o }: { o: OrderRow }) {
  const u = shipUrgency(o);
  if (!u) return null;
  return <b style={{ color: u === "late" ? "var(--red)" : "var(--sky)" }}>{u === "late" ? "발송 기한 지남" : `${shipDay(o.ship_by)}까지 발송`}</b>;
}

function Line({ o }: { o: OrderRow }) {
  return (
    <span className="t">
      <b>{o.goods_name}{o.is_test && <span className="sub small"> · 테스트</span>}</b>
      <small title={`${o.recipient_masked} · ${when(o.ordered_at)}`}><Due o={o} />{marketName(o)} · {o.spec && `${o.spec} `}{o.quantity}개 · {o.recipient_masked.split(" · ")[0]} · {o.supplier_name ?? "공급사 미정"} · {when(o.ordered_at)}</small>
    </span>
  );
}

/** 못 보내는 주문의 발송 기한 미루기. */
function Delay({ o }: { o: OrderRow }) {
  const tomorrow = kstDay(new Date(Date.now() + 864e5));
  return (
    <details style={{ marginTop: 6 }}>
      <summary className="sub small" style={{ cursor: "pointer" }}>{o.delay_reason ? "발송지연 다시 바꾸기" : "발송지연"}</summary>
      <form action={delayOrderAction.bind(null, o.id)} style={{ marginTop: 8 }}>
        <p className="sub small">{o.platform === "naver" ? "스마트스토어에 바로 발송지연으로 등록하고 고객에게 새 날짜가 안내돼요." : `${marketName(o)} 판매자 화면에서 먼저 발송지연을 처리한 뒤, 같은 날짜를 여기에 적어 주세요. 셀러픽이 대신 등록하지는 않아요.`}</p>
        <div className="inline" style={{ marginTop: 8, flexWrap: "wrap" }}>
          <input type="date" name="day" min={tomorrow} required aria-label="새 발송 날짜" style={{ flex: "1 1 140px" }} />
          <select name="reason" aria-label="이유" style={{ flex: "1 1 120px" }}>{Object.entries(DELAY_REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <button className="btn sm">미루기</button>
        </div>
      </form>
    </details>
  );
}

/** 취소·반품·교환 요청 하나. 승인과 환불은 판매처에서 셀러가 한다. */
function Claim({ o }: { o: OrderRow }) {
  const kind = o.claim_kind!, sent = o.po_status === "sent" || o.status === "new";
  return (
    <div>
      <div className="row"><Line o={o} /><span className="dot red">{CLAIMS[kind]} 요청</span></div>
      <p className="sub small" style={{ marginTop: 6 }}>
        {o.claim_note && `${o.claim_note}. `}
        {sent ? (o.status === "new" ? "발주를 멈춰 뒀어요. " : "이미 공급처에 넘긴 발주면 보내지 말라고 먼저 알려 주세요. ") : ""}
        {marketName(o)}에서 요청을 처리한 뒤 눌러 주세요.
      </p>
      <div className="actions" style={{ marginTop: 8 }}>
        {sent && kind === "cancel" ? <form action={cancelOrderAction.bind(null, o.id)}><button className="btn sm primary">취소 승인했어요</button></form> : (
          <form action={finishClaimAction.bind(null, o.id)} className="inline">
            <input name="back" inputMode="numeric" placeholder="공급처에서 돌려받을 돈" aria-label="공급처에서 돌려받을 돈" style={{ minHeight: 36 }} />
            <button className="btn sm primary">{kind === "exchange" ? "교환 끝냄" : "환불 끝냄"}</button>
          </form>
        )}
        <form action={dropClaimAction.bind(null, o.id)}><button className="btn sm">{sent ? "거절하고 그대로 보내기" : "요청이 없어졌어요"}</button></form>
      </div>
    </div>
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
        {g.contact_phone && alimtalkReady() && (
          <form action={notifySupplierAction.bind(null, g.id, "/orders")}>
            <button className="btn sm" title={g.contact_phone}>{g.fresh ? "알림톡 보내기" : "알림톡 다시 보내기"}</button>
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
        <div className="notice"><I name="lock" /><span><b>주문 수집과 발주는 스탠다드 요금제부터예요.</b><br />판매처 주문을 가져와 공급처별 발주서로 묶고, 받은 송장을 판매처에 올려 드려요. <Link href="/settings#plans">요금제 보기</Link></span></div>
      </>
    );
  }
  const q = await searchParams;
  const [orders, groups, conns, products, exports, alerts] = await Promise.all([
    listOrders(s.id),
    sheetGroups(s.id),
    withSeller(s.id, (tx) => tx`select platform from store_connections where not test_mode`),
    listProducts(s.id),
    trackingExports(s.id),
    listAlerts(s.id),
  ]);
  const live = conns.length > 0;
  const claims = orders.filter((o) => o.claim_at && !o.claim_done_at);
  const byDue = (a: OrderRow, b: OrderRow) => +new Date(a.ship_by) - +new Date(b.ship_by);
  const fresh = orders.filter((o) => o.status === "new" && !claims.includes(o)).sort(byDue);
  const waiting = orders.filter((o) => o.po_status === "sent" && !claims.includes(o)).sort(byDue);
  const failed = orders.filter((o) => o.po_status === "push_failed");
  const shipped = orders.filter((o) => o.po_status === "shipped");
  const done = orders.filter((o) => o.po_status === "pushed").slice(0, 20);
  const manual = orders.filter((o) => o.status === "manual").length;
  const canceled = orders.filter((o) => o.status === "canceled").length;


  return (
    <>
      <Top title="주문·발주">
        {live
          ? <form action={syncOrdersAction}><button className="ib" aria-label="주문 불러오기" title={`${conns.map((c) => PLATFORMS[c.platform as keyof typeof PLATFORMS]).join("·")} 주문 불러오기`}><I name="refresh" /></button></form>
          : <form action={createTestOrderAction}><button className="btn sm">테스트 주문 만들기</button></form>}
      </Top>
      <Flash searchParams={searchParams} ok={{
        synced: "판매처 주문을 불러왔어요.", linked: "상품을 이었어요. 같은 판매처 상품의 다음 주문부터는 자동으로 공급처가 붙어요.",
        testOrder: "테스트 주문을 만들었어요. 공급처별 발주서에 들어갔어요.", mailed: "발주서를 메일로 보냈어요.",
        notified: "공급처에 알림톡으로 발주 링크를 보냈어요.", filed: "송장을 넣고 판매처에 등록했어요.", copied: "복사했어요.", canceled: "주문을 취소했어요. 미리 지급한 돈은 공급처 화면에 환급 대기로 남아요.",
        imported: "주문을 넣었어요. 공급처가 정해진 상품은 바로 발주서로 들어가요.", importedSame: "이미 넣은 주문이에요. 새로 들어간 건 없어요.",
        tracked: "송장을 넣었어요.", delayed: "발송 기한을 미뤘어요.", claimed: "요청을 접수했어요.", claimDone: "요청을 끝냈어요. 돌려받을 돈은 공급처 화면에 환급 대기로 남아요.",
        claimDropped: "요청을 없앴어요.", pushed: "판매처에 송장을 등록했어요.",
      }} />
      {!live && <p className="hint" style={{ margin: "-8px 0 12px" }}>연결된 판매처가 없어 테스트 모드예요. 테스트 주문의 송장은 판매처로 보내지 않아요. <Link href="/settings">판매처 연결</Link></p>}

      {alerts.length > 0 && (
        <div className="sec" id="alerts">
          <h2>공급처에 알려 주세요 <small>{alerts.length}건</small></h2>
          <p className="hint" style={{ margin: "-4px 0 8px" }}>이미 넘긴 발주가 바뀌었는데 메일로 알리지 못했어요. 공급처에 먼저 연락해 주세요.</p>
          <div className="panel">{alerts.map((a) => (
            <div key={a.id} className="row">
              <span className="t"><b>{a.supplier}</b><small className="wrap">{a.alert}</small></span>
              <form action={clearAlertAction.bind(null, a.id)}><button className="btn sm">알렸어요</button></form>
            </div>
          ))}</div>
        </div>
      )}

      {claims.length > 0 && (
        <div className="sec" id="claims">
          <h2>취소·반품·교환 요청 <small>{claims.length}건</small></h2>
          <div className="panel">{claims.map((o) => <Claim key={o.id} o={o} />)}</div>
        </div>
      )}

      {groups.length > 0 && (
        <div className="sec">
          <h2>공급처별 발주서 <small>{groups.reduce((n, g) => n + g.fresh, 0)}건 보낼 차례</small></h2>
          <div className="panel">{groups.map((g) => <SheetCard key={g.id} g={g} />)}</div>
          <form action={trackingFileAction.bind(null, "/orders")} className="upline">
            {q.pw && <input name="password" type="password" placeholder="엑셀 비밀번호" aria-label="엑셀 비밀번호" style={{ width: 130 }} />}
            <span className="t"><b>송장 파일 올리기</b><small className="wrap">공급처가 택배사·송장번호를 채워 보낸 파일을 그대로 올리면 판매처까지 한 번에 등록해요. 엑셀·CSV·비밀번호 걸린 엑셀, 공급처 자체 양식도 돼요.</small></span>
            <FilePick label="파일 고르기" />
          </form>
          <PasteTracking action={trackingTextAction.bind(null, "/orders")} title="카톡·문자로 받은 송장 붙여 넣기" />
        </div>
      )}
      {!groups.length && !fresh.length && <div className="notice"><I name="check" /><span>지금 보낼 발주서가 없어요. 새 주문이 들어오면 공급처별로 바로 묶여요.</span></div>}

      {fresh.length > 0 && (
        <div className="sec">
          <h2>공급처 미정 <small>{fresh.length}건</small></h2>
          <p className="hint" style={{ margin: "-4px 0 8px" }}>셀러픽 상품을 고르거나 상품에 공급처를 정하면 바로 그 공급처 발주서로 들어가요.</p>
          <div className="panel">
            {fresh.map((o) => (
              <div key={o.id}>
                <div className="row">
                  <Line o={o} />
                  {o.product_id && <Link className="dot red" href={`/products/${o.product_id}`}>공급처 정하기</Link>}
                  <form action={markManualAction.bind(null, o.id)}><button className="btn link small" title="직접 처리한 주문은 발주서에 넣지 않아요">직접 처리함</button></form>
                  <form action={cancelOrderAction.bind(null, o.id)}><button className="btn link small">취소</button></form>
                </div>
                {!o.product_id && (
                  <form action={linkProductAction.bind(null, o.id)} className="inline" style={{ marginTop: 8 }}>
                    <select name="productId" required aria-label={`${o.goods_name}에 이을 셀러픽 상품`} defaultValue="" style={{ flex: 1 }}>
                      <option value="" disabled>{marketName(o)} 상품 → 셀러픽 상품 고르기</option>
                      {products.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                    </select>
                    <button className="btn sm">잇기</button>
                  </form>
                )}
                {!o.is_test && <Delay o={o} />}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="sec" id="import">
        <h2>다른 판매처 주문</h2>
        <div className="panel">
          <form action={importOrdersAction}>
            <span className="t"><b>주문 엑셀 올리기</b></span>
            <p className="sub small">롯데온·SSG·오늘의집처럼 바로 연결이 안 되는 곳에서 받은 주문 파일을 그대로 올려 주세요. 같은 주문은 한 번만 들어가요.</p>
            <div className="inline" style={{ marginTop: 8, flexWrap: "wrap", alignItems: "center" }}>
              <input name="mall" required maxLength={30} list="malls" placeholder="판매처 이름 (예: 롯데온)" aria-label="판매처 이름" style={{ flex: "1 1 160px" }} />
              <datalist id="malls">{exports.map((x) => <option key={x.mall} value={x.mall} />)}</datalist>
              {q.pw && <input name="password" type="password" placeholder="엑셀 비밀번호" aria-label="주문 엑셀 비밀번호" style={{ flex: "0 1 140px" }} />}
              <FilePick label="파일 고르기" accept=".xlsx,.xls,.csv" />
            </div>
          </form>
          {exports.map((x) => (
            <div key={x.mall} className="row">
              <span className="t"><b>{x.mall} 송장 파일</b><small>{x.fresh ? `새 송장 ${x.fresh}건 · 받아서 판매처 관리자 화면에 올려 주세요` : "지난 7일 송장을 다시 받을 수 있어요"}</small></span>
              <DownloadSheet href={`/orders/tracking?mall=${encodeURIComponent(x.mall)}`} label={x.fresh ? "송장 파일 받기" : "다시 받기"} primary={x.fresh > 0} />
            </div>
          ))}
        </div>
      </div>

      {failed.length > 0 && (
        <div className="sec">
          <h2>판매처 송장 등록 실패 <small>{failed.length}건</small></h2>
          <div className="panel">
            {failed.map((o) => (
              <div key={o.id}>
                <div className="row"><Line o={o} />
                  <form action={retryPushAction.bind(null, o.po_id!)}><button className="btn sm">다시 등록</button></form></div>
                <p className="small" style={{ color: "var(--red)", marginTop: 4 }}>{o.push_error}</p>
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
                    {o.po_status === "shipped" ? <span className="dot blue">{o.platform === "file" ? "송장 파일로 보내기" : "판매처 등록 중"}</span>
                      : o.payout_id ? <span className="dot green">지급됨</span>
                      : o.pay_hold_reason ? <span className="dot red" title="자동 지급 보류">지급 보류</span>
                      : <span className="dot">발주함</span>}
                    {o.pay_hold_reason && !o.payout_id && <small>{o.pay_hold_reason}</small>}
                    {o.po_status === "sent" && <form action={cancelOrderAction.bind(null, o.id)}><button className="btn link small">주문 취소</button></form>}
                  </span>
                </div>
                {o.po_status === "sent" && <CopyFields orderId={o.id} />}
                {o.po_status === "sent" && !o.is_test && <Delay o={o} />}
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
          <h2>판매처 송장 등록 완료</h2>
          <div className="panel">
            {done.map((o) => (
              <div key={o.id}>
                <div className="row"><Line o={o} /><span className="v"><span className="dot green">{o.claim_done_at ? `${CLAIMS[o.claim_kind!]} 끝남` : o.carrier}</span><small>{fmtTracking(o.tracking_number ?? "")}</small></span></div>
                {!o.claim_at && (
                  <details style={{ marginTop: 6 }}>
                    <summary className="sub small" style={{ cursor: "pointer" }}>반품·교환 접수</summary>
                    <form action={openClaimAction.bind(null, o.id)} className="inline" style={{ marginTop: 8 }}>
                      <select name="kind" aria-label="종류" style={{ flex: "0 0 88px" }}><option value="return">반품</option><option value="exchange">교환</option></select>
                      <input name="note" maxLength={200} placeholder="이유 (예: 단순 변심)" aria-label="이유" />
                      <button className="btn sm">접수</button>
                    </form>
                  </details>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      {(manual > 0 || canceled > 0) && <p className="hint">직접 처리한 주문 {manual}건, 취소된 주문 {canceled}건은 목록에서 뺐어요.</p>}
    </>
  );
}
