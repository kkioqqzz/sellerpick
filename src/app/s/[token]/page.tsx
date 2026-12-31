import { notFound } from "next/navigation";
import { supplierByToken } from "@/lib/suppliers";
import { openPurchaseOrders, recentCanceled } from "@/lib/orders";
import { supplierTrackingAction, supplierTrackingFileAction, supplierTrackingTextAction } from "../../actions";
import { CopyText, FilePick } from "@/components/sheet-buttons";
import { I } from "@/components/icons";
import { Flash, type Search } from "@/components/ui";
import { PasteTracking } from "@/components/paste-tracking";
import { TrackingForm } from "@/components/tracking-form";

export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

// 공급사 전용 화면: 로그인 없이 링크 토큰으로만 열린다. 이 공급사에 온 발주만 보인다.
export default async function SupplierLink({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Search }) {
  const { token } = await params;
  const [sup, q] = await Promise.all([supplierByToken(token), searchParams]);
  if (!sup) notFound();
  const [open, canceled] = await Promise.all([openPurchaseOrders(sup.seller_id, sup.id), recentCanceled(sup.seller_id, sup.id)]);
  const waiting = open.filter((o) => o.status === "sent");
  const entered = open.filter((o) => o.status !== "sent");

  return (
    <div className="app"><main className="screen noTab">
      <div className="head"><div>
        <p className="brand" style={{ padding: 0 }}><img src="/logo.svg" alt="" /><span>셀러<b>픽</b></span></p>
        <h1>{sup.name} 발주 목록</h1>
        <p className="sub">상품을 보내신 뒤 택배사와 송장번호를 넣어 주세요. 넣으면 바로 셀러에게 전달돼요.</p>
      </div></div>
      <Flash searchParams={searchParams} ok={{ tracked: "송장을 전달했어요. 감사합니다.", filed: "송장을 받았어요. 감사합니다." }} />

      {canceled.length > 0 && (
        <div className="alert" role="alert"><div>
          <b>취소된 주문이에요. 보내지 마세요.</b>
          {canceled.map((c) => <div key={c.id} className="small">{c.goods_name} {c.spec} × {c.quantity} · {c.temu_order_sn}</div>)}
        </div></div>
      )}
      {waiting.length === 0 && <div className="card"><p>지금 보내실 발주가 없어요.</p></div>}
      {waiting.length > 0 && (
        <>
          <div className="actions" style={{ marginTop: 0, marginBottom: 12 }}>
            <a className="btn sm primary" href={`/s/${token}/sheet`} download><I name="download" />발주서 받기 ({waiting.length}건)</a>
            <form action={supplierTrackingFileAction.bind(null, token)} className="actions" style={{ margin: 0 }}>
              {q.pw && <input name="password" type="password" placeholder="엑셀 비밀번호" aria-label="엑셀 비밀번호" style={{ width: 130 }} />}
              <FilePick label="송장 채운 파일 올리기" />
            </form>
          </div>
          <p className="hint" style={{ margin: "-4px 0 12px" }}>받은 파일의 택배사·송장번호 칸을 채워 올리면 한 번에 끝나요. 쓰시는 송장 파일(받는분·연락처·송장번호가 있는 것)을 그대로 올려도 돼요. 이름·주소는 눌러서 복사돼요.</p>
          <PasteTracking action={supplierTrackingTextAction.bind(null, token)} title="송장을 글로 붙여 넣기" />
        </>
      )}
      {waiting.length > 0 && (
        <div className="panel">
          {waiting.map((o) => (
            <div key={o.id}>
              <p className="title">{o.goods_name}{o.is_test && <span className="sub small"> · 테스트 주문</span>}</p>
              <p className="small">{o.spec} × {o.quantity}개 · 주문번호 <CopyText value={o.temu_order_sn} /></p>
              <p className="small" style={{ margin: "6px 0 10px" }}>
                <b><CopyText value={o.recipient.name} /></b> · <CopyText value={o.recipient.phone} /><br />
                (<CopyText value={o.recipient.postCode} />) <CopyText value={o.recipient.address} />
              </p>
              <TrackingForm action={supplierTrackingAction.bind(null, token, o.id)} />
            </div>
          ))}
        </div>
      )}
      {entered.length > 0 && (
        <>
          <h2>송장 넣은 발주</h2>
          <div className="panel">
            {entered.map((o) => (
              <div key={o.id} className="row">
                <div className="grow"><p className="title">{o.goods_name}</p><p className="sub small">{o.temu_order_sn}</p></div>
                <span className="dot green">{o.carrier} {o.tracking_number}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </main></div>
  );
}
