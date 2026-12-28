import { notFound } from "next/navigation";
import { requireSeller } from "@/lib/auth";
import { CONNECT_TYPES, getSupplier, linkUrl } from "@/lib/suppliers";
import { MALLS } from "@/lib/mall-base";
import { listClaims, listPayouts, openPurchaseOrders } from "@/lib/orders";
import { hasFeature } from "@/lib/plans";
import {
  addDepositAction, connectMallAction, mailSheetAction, mallOrderAction, markPaidAction, placeMallAction, resolveClaimAction, rotateLinkAction, sellerTrackingAction, setTrustedAction, shipFeeAction,
  sheetColumnsAction, sheetTemplateAction, supplierMailAction, trackingFileAction, notifySupplierAction, trackingTextAction,
} from "../../../actions";
import { DEFAULT_TEMPLATE, FIELDS, FORMATS } from "@/lib/order-sheet";
import { getSheetTemplate } from "@/lib/orders";
import { CopySheet, DownloadSheet, FilePick } from "@/components/sheet-buttons";
import { Flash, Top, won, type Search } from "@/components/ui";
import { Toggle } from "@/components/app-frame";
import { I } from "@/components/icons";
import { PasteTracking } from "@/components/paste-tracking";
import { alimtalkReady } from "@/lib/alimtalk";
import { TrackingForm } from "@/components/tracking-form";
import { TimePicks } from "@/components/time-picks";
import { getAutomation } from "@/lib/automation";
import { kstDay } from "@/lib/market-base";

export default async function SupplierPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Search }) {
  const { id } = await params;
  const s = await requireSeller();
  const sup = /^[0-9a-f-]{36}$/i.test(id) ? await getSupplier(s.id, id) : null;
  if (!sup) notFound();
  const [open, payouts, claims, custom, auto, q] = await Promise.all([
    openPurchaseOrders(s.id, id), listPayouts(s.id, id), listClaims(s.id, id), getSheetTemplate(s.id, id), getAutomation(s.id), searchParams,
  ]);
  const t = custom ?? DEFAULT_TEMPLATE;
  const pro = hasFeature(s.plan, "autoOrder");
  const waiting = open.filter((o) => o.status === "sent");
  const fresh = waiting.filter((o) => !o.is_test && !o.sheet_sent_at);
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
        resolved: "환급을 정리했어요.", template: "발주서 양식을 바꿨어요. 다음 발주서부터 이 칸대로 나가요.", mailed: "발주서를 메일로 보냈어요.",
        filed: "송장을 넣고 판매처에 등록했어요.", notified: "공급처에 알림톡으로 발주 링크를 보냈어요.", mailSaved: "저장했어요.", copied: "복사했어요.",
        mallOn: "도매몰에 연결했어요.", mallOff: "도매몰 연결을 끊었어요.", mallPlaced: "도매몰에 주문을 넣었어요. 송장이 나오면 자동으로 가져와요.", mallSaved: "저장했어요.", shipSaved: "배송비를 저장했어요. 다음 발주부터 붙어요.",
      }} />

      {sup.connect_type === "api" && (
        <div className="sec" id="mall">
          <h2>도매몰 연결 <small>{sup.mall_session_enc ? `${MALLS[sup.mall!]} 연결됨` : "연결 전"}</small></h2>
          {sup.mall_error && <div className="notice bad" role="alert"><I name="alert" /><span>{sup.mall_error}</span></div>}
          {sup.mall_session_enc && fresh.length > 0 && (
            <form action={placeMallAction.bind(null, sup.id)} style={{ marginBottom: 12 }}>
              <p className="sub small" style={{ marginBottom: 8 }}>누르면 {MALLS[sup.mall!]}에 충전해 둔 돈으로 바로 결제돼요. 상품값 {won(fresh.reduce((n, o) => n + o.cost_krw, 0))}에 배송비가 더해져요. 한 번에 20건까지 넣어요.</p>
              <button className="btn primary block">새 발주 {fresh.length}건 주문 넣기</button>
            </form>
          )}
          <details open={!sup.mall_session_enc} className="panel">
            <summary className="sub small" style={{ cursor: "pointer", padding: 16 }}>{sup.mall_session_enc ? "다시 연결하거나 끊기" : "연결하기"}</summary>
            <form action={connectMallAction.bind(null, sup.id)}>
              <label htmlFor="mall-kind" style={{ marginTop: 0 }}>도매몰</label>
              <select id="mall-kind" name="mall" defaultValue={sup.mall === "ownerclan" ? "ownerclan" : "domeggook:supply"} aria-label="도매몰">
                <option value="domeggook:supply">도매매 (한 개부터 배송대행)</option>
                <option value="domeggook:dome">도매꾹 (묶음 도매)</option>
                <option value="ownerclan">오너클랜</option>
              </select>
              <p className="sub small" style={{ marginTop: 8 }}>도매꾹·도매매는 먼저 <a href="https://mobile.domeggook.com/privateAPI/management" target="_blank" rel="noreferrer">Private API 관리</a>에서 로그인·구매관리·주문 권한을 승인받아야 해요. 비밀번호는 연결할 때 한 번만 쓰고 저장하지 않아요.</p>
              <p className="sub small">오너클랜은 API 키 없이 판매사 아이디로 연결해요. 오너클랜 방식이 매번 비밀번호를 요구해서 암호화해 저장해요.</p>
              <label htmlFor="apiKey">API 키 (도매꾹·도매매만)</label><input id="apiKey" name="apiKey" autoComplete="off" />
              <label htmlFor="mallId">아이디</label><input id="mallId" name="mallId" autoComplete="off" />
              <label htmlFor="mallPw">비밀번호</label><input id="mallPw" name="mallPw" type="password" autoComplete="off" />
              <div className="actions" style={{ marginTop: 12 }}>
                <button className="btn sm primary">{sup.mall_session_enc ? "다시 연결" : "연결"}</button>
                {sup.mall_session_enc && <button className="btn sm" name="off" value="1">연결 끊기</button>}
              </div>
            </form>
          </details>
        </div>
      )}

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
                  <span className="t"><b>{c.goods_name}</b><small>{c.temu_order_sn}{c.mall_order_no && ` · 도매몰에서 주문 ${c.mall_order_no}을 취소해 주세요`}</small></span>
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
            <span className="t"><b>{sup.trusted ? "믿고 맡기는 중" : "직접 발주서 보내기"}</b>
              <small>{sup.mall_session_enc ? "켜면 새 발주를 도매몰에 자동으로 넣어요. 건별·하루 한도 안에서만 결제하고, 송장까지 끝난 발주가 한 건 이상 있어야 켤 수 있어요." : "켜면 자동화 설정에 따라 이 공급사에는 발주서 메일이나 알림톡이 자동으로 나가고, 예치금에서 한도 안으로 지급해요. 송장까지 끝난 발주가 한 건 이상 있어야 켤 수 있어요."}</small></span>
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

      <div className="sec" id="sheet">
        <h2>발주서 <small>{custom ? `공급처 양식 · ${FORMATS[t.format ?? "xlsx"]}` : "기본 양식 · 엑셀"}</small></h2>
        {waiting.length > 0 && (
          <div className="actions" style={{ marginTop: 0, marginBottom: 12 }}>
            <DownloadSheet href={`/suppliers/${sup.id}/sheet`} label="파일 받기" primary />
            <CopySheet href={`/suppliers/${sup.id}/sheet?copy=1`} />
            {sup.contact_email && <form action={mailSheetAction.bind(null, sup.id, `/suppliers/${sup.id}`)}><button className="btn sm"><I name="mail" />메일로 보내기</button></form>}
            {sup.contact_phone && alimtalkReady() && <form action={notifySupplierAction.bind(null, sup.id, `/suppliers/${sup.id}`)}><button className="btn sm">알림톡 보내기</button></form>}
            <form action={trackingFileAction.bind(null, `/suppliers/${sup.id}`)} className="actions" style={{ margin: 0 }}>
              {q.pw && <input name="password" type="password" placeholder="엑셀 비밀번호" aria-label="엑셀 비밀번호" style={{ width: 140 }} />}
              <FilePick label="송장 파일 올리기" />
            </form>
          </div>
        )}
        <form action={supplierMailAction.bind(null, sup.id)} className="panel" style={{ marginBottom: 12 }}>
          <div>
            <label htmlFor="emails" style={{ marginTop: 0 }}>발주 메일 (여러 개면 쉼표로)</label>
            <input id="emails" name="emails" defaultValue={sup.contact_email ?? ""} placeholder="order@example.com" />
            <label htmlFor="phone">메일을 안 쓰면 휴대폰 (알림톡으로 발주 링크를 보내요)</label>
            <input id="phone" name="phone" inputMode="tel" defaultValue={sup.contact_phone ?? ""} placeholder="010-0000-0000" />
            {!alimtalkReady() && <p className="hint">알림톡은 준비 중이에요. 번호를 적어 두면 열리는 대로 쓸 수 있어요. 그전에는 아래 전용 링크를 보내 주세요.</p>}
            {pro && (<>
              <label className="switch-card" style={{ margin: "16px 0 8px" }}>
                <span className="t"><b>이 공급처만 발주 시각 따로</b><small>끄면 전체 설정({auto.order_times.join(", ") || "주문 들어올 때마다"})을 따라요</small></span>
                <Toggle name="ownTimes" label="이 공급처만 발주 시각 따로" defaultChecked={!!sup.order_times} />
              </label>
              <TimePicks value={sup.order_times ?? []} />
            </>)}
            <button className="btn sm" style={{ marginTop: 12 }}>저장</button>
          </div>
        </form>
        <form action={sheetTemplateAction.bind(null, sup.id)} className="upline">
          <span className="t"><b>공급처 양식 파일 올리기</b><small className="wrap">공급처·도매몰이 쓰는 발주서나 대량 주문 양식(빈 양식도 돼요)을 올리면 칸 이름·순서·파일 형식을 그대로 맞춰요. xlsx·csv·비밀번호 걸린 엑셀·관리자 화면에서 받은 엑셀 모두 돼요.</small></span>
          {q.pw && <input name="password" type="password" placeholder="엑셀 비밀번호" aria-label="양식 엑셀 비밀번호" style={{ width: 130 }} />}
          <FilePick label="양식 고르기" />
        </form>
        <details style={{ marginTop: 12 }}>
          <summary className="sub small" style={{ cursor: "pointer" }}>칸 {t.columns.length}개 · 파일 형식 · 보내는 분 보기·고치기</summary>
          <form action={sheetColumnsAction.bind(null, sup.id)} className="panel" style={{ marginTop: 8 }}>
            <div className="grid2">
              <div><label htmlFor="format">파일 형식</label>
                <select id="format" name="format" defaultValue={t.format ?? "xlsx"}>
                  {Object.entries(FORMATS).map(([f, label]) => <option key={f} value={f}>{label}</option>)}
                </select></div>
              <div><label htmlFor="sender">보내는 분 (비우면 셀러 이름)</label><input id="sender" name="sender" defaultValue={t.sender ?? ""} /></div>
            </div>
            <div><label htmlFor="senderPhone">보내는 분 연락처</label><input id="senderPhone" name="senderPhone" defaultValue={t.senderPhone ?? ""} inputMode="tel" placeholder="010-0000-0000" /></div>
            {t.columns.map((c, i) => (
              <div key={i} className="inline" style={{ flexWrap: "nowrap" }}>
                <input name="h" defaultValue={c.h} aria-label={`${i + 1}번째 칸 이름`} />
                <select name="f" defaultValue={c.f ?? ""} aria-label={`${i + 1}번째 칸에 넣을 값`} style={{ flex: "0 0 140px" }}>
                  <option value="">빈칸으로</option>
                  {Object.entries(FIELDS).map(([f, label]) => <option key={f} value={f}>{label}</option>)}
                </select>
              </div>
            ))}
            <div className="actions" style={{ marginTop: 0 }}>
              <button className="btn sm primary">저장</button>
              {custom && <button className="btn sm" name="reset" value="1">기본 양식으로</button>}
            </div>
          </form>
        </details>
      </div>

      <div className="sec">
        <h2>배송비</h2>
        <form action={shipFeeAction.bind(null, sup.id)} className="inline">
          <input name="won" inputMode="numeric" defaultValue={sup.ship_fee_krw || ""} placeholder="공급가와 따로 내는 배송비 (원)" aria-label="공급처 배송비" />
          <button className="btn">저장</button>
        </form>
        <p className="hint">고객 한 명이 같은 주문에서 여러 개를 사면 한 번만 붙어요(합포장). 지급할 돈과 정산에 더해져요.</p>
      </div>

      <div className="sec">
        <h2>매입 명세</h2>
        <form action={`/suppliers/${sup.id}/ledger`} className="inline">
          <input type="month" name="month" required defaultValue={kstDay(new Date()).slice(0, 7)} aria-label="명세를 볼 달" />
          <button className="btn"><I name="download" />엑셀 받기</button>
        </form>
      </div>

      <div className="sec">
        <h2>공급사 전용 링크</h2>
        <div className="panel">
          <div>
            <p className="sub small" style={{ marginBottom: 8 }}>공급사는 로그인 없이 이 링크에서 발주를 보고 송장을 넣어요. 링크가 새면 새로 만들어 주세요.</p>
            <input readOnly value={link ?? ""} aria-label="공급사 전용 링크" />
            <div className="actions" style={{ marginTop: 12 }}>
              <form action={rotateLinkAction.bind(null, sup.id)}><button className="btn sm">링크 새로 만들기</button></form>
            </div>
          </div>
        </div>
      </div>

      {waiting.length > 0 && (
        <div className="sec">
          <h2>송장 대기 <small>{waiting.length}건</small></h2>
          <p className="hint" style={{ margin: "-4px 0 8px" }}>공급사가 메일·전화로 송장을 알려 주면 여기서 대신 넣어도 돼요.</p>
          <PasteTracking action={trackingTextAction.bind(null, `/suppliers/${sup.id}`)} title="카톡·문자로 받은 송장 붙여 넣기" />
          <div className="panel">
            {waiting.map((o) => (
              <div key={o.id}>
                <div className="row"><span className="t"><b>{o.goods_name}</b><small>{o.spec} × {o.quantity} · {o.temu_order_sn}</small></span></div>
                {sup.connect_type === "api" && !o.is_test && (<>
                  {o.mall_note && <p className="small" style={{ marginTop: 8, color: "var(--red)" }}>{o.mall_note}</p>}
                  {o.mall_order_no ? <p className="sub small" style={{ marginTop: 8 }}>도매몰 주문번호 {o.mall_order_no}</p> : (
                    <form action={mallOrderAction.bind(null, sup.id, o.id, "no")} className="inline" style={{ marginTop: 8 }}>
                      <input name="value" required placeholder="도매몰 주문번호 (직접 넣었을 때)" aria-label="도매몰 주문번호" />
                      <button className="btn">저장</button>
                    </form>
                  )}
                  {!o.mall_order_no && o.mall_sending_at && (
                    <form action={mallOrderAction.bind(null, sup.id, o.id, "release")} style={{ marginTop: 8 }}>
                      <button className="btn sm">도매몰에 주문이 없어요, 다시 넣을게요</button>
                    </form>
                  )}
                  {!o.mall_order_no && !o.mall_sending_at && o.spec && (
                    <form action={mallOrderAction.bind(null, sup.id, o.id, "option")} className="inline" style={{ marginTop: 8 }}>
                      <input name="value" defaultValue={o.mall_options?.[o.spec.trim()] ?? ""} placeholder={sup.mall === "ownerclan" ? "옵션 (예: 화이트 / L)" : "옵션코드 (예: 01_03)"} aria-label="도매몰 옵션" />
                      <button className="btn">옵션 잇기</button>
                    </form>
                  )}
                </>)}
                <div style={{ marginTop: 8 }}><TrackingForm action={sellerTrackingAction.bind(null, o.id, `/suppliers/${sup.id}`)} /></div>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
