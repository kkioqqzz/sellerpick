import { requireSeller } from "@/lib/auth";
import { withSeller } from "@/lib/db";
import Link from "next/link";
import { PLANS, hasFeature, type PlanId } from "@/lib/plans";
import { getAutomation } from "@/lib/automation";
import { listSuppliers } from "@/lib/suppliers";
import { saveAutomationAction, saveTemuAction } from "../../actions";
import { Flash, won, type Search } from "@/components/ui";

const FEATURE_NAMES = { detailPage: "상세페이지 자동 생성", orderSync: "테무 주문 수집", approvalOrder: "발주 (승인 후 전송)", autoOrder: "자동 발주", autoPay: "공급사 자동 지급" };

export default async function Settings({ searchParams }: { searchParams: Search }) {
  const s = await requireSeller();
  const [conn] = await withSeller(s.id, (tx) => tx`select * from store_connections where seller_id = ${s.id} and platform = 'temu'`);
  const testMode = conn?.test_mode ?? true;
  const pro = hasFeature(s.plan, "autoOrder");
  const [auto, suppliers] = await Promise.all([getAutomation(s.id), listSuppliers(s.id)]);
  const trusted = suppliers.filter((x) => x.trusted);
  return (
    <>
      <div className="head"><div><h1>설정</h1><p className="sub">{s.email}</p></div></div>
      <Flash searchParams={searchParams} ok={{ saved: "저장했어요.", autoSaved: "자동화 설정을 저장했어요." }} />

      <form className="card" action={saveTemuAction}>
        <h2>테무 연결</h2>
        <p className="sub small">
          {conn?.access_token_enc ? "토큰이 저장돼 있어요." : "아직 연결 전이에요."} 테무 셀러센터에서 셀러픽 앱을 승인하면 받는 액세스 토큰을 넣어 주세요.
          토큰은 암호화해서 저장해요.
        </p>
        <label htmlFor="accessToken">액세스 토큰 {conn?.access_token_enc && "(바꿀 때만 입력)"}</label>
        <input id="accessToken" name="accessToken" type="password" autoComplete="off" />
        <div className="grid2">
          <div><label htmlFor="costTemplate">배송비 템플릿 ID</label><input id="costTemplate" name="costTemplate" defaultValue={conn?.cost_template_id ?? ""} placeholder="LFT-..." /></div>
          <div><label htmlFor="shipmentLimitDay">발송 소요일</label><input id="shipmentLimitDay" name="shipmentLimitDay" inputMode="numeric" defaultValue={conn?.shipment_limit_day ?? 2} /></div>
        </div>
        <label className="check"><input type="checkbox" name="testMode" defaultChecked={testMode} /> 테스트 모드 (실제 테무에는 올리지 않음)</label>
        <div className="actions"><button className="btn primary">저장</button></div>
      </form>

      <form className="card" action={saveAutomationAction}>
        <h2>자동화</h2>
        <p className="sub small">
          {pro ? "켜도 '믿고 맡긴' 공급사 주문만 자동으로 처리해요. 나머지는 지금처럼 승인 버튼을 기다려요."
            : <>자동 발주·자동 지급은 프로 요금제부터예요. 지금은 승인 버튼으로 발주해요.</>}
        </p>
        <fieldset disabled={!pro} style={{ border: 0, padding: 0, margin: "8px 0 0" }}>
          <label className="check toggle-row"><span>새 주문이 들어오면 바로 공급사에 발주</span><input type="checkbox" name="autoOrder" defaultChecked={auto.auto_order} /></label>
          <label className="check toggle-row"><span>발주하면 공급사 예치금에서 바로 지급</span><input type="checkbox" name="autoPay" defaultChecked={auto.auto_pay} /></label>
          <div className="grid2">
            <div><label htmlFor="perOrder">한 건 지급 한도 (원)</label><input id="perOrder" name="perOrder" inputMode="numeric" defaultValue={auto.pay_per_order_limit_krw} /></div>
            <div><label htmlFor="daily">하루 지급 한도 (원)</label><input id="daily" name="daily" inputMode="numeric" defaultValue={auto.pay_daily_limit_krw} /></div>
          </div>
          <p className="sub small" style={{ marginTop: 12 }}>
            믿고 맡긴 공급사: {trusted.length ? trusted.map((x, i) => <span key={x.id}>{i > 0 && ", "}<Link href={`/suppliers/${x.id}`}>{x.name}</Link></span>) : "아직 없어요. 공급사 화면에서 송장까지 한 번 끝낸 뒤 켤 수 있어요."}
          </p>
          <div className="actions"><button className="btn">자동화 저장</button></div>
        </fieldset>
      </form>

      <div className="card">
        <h2>요금제</h2>
        <table>
          <thead><tr><th>기능</th>{(Object.keys(PLANS) as PlanId[]).map((id) => <th key={id}>{PLANS[id].name}{id === s.plan && " (지금)"}<br />{won(PLANS[id].priceKrw)}</th>)}</tr></thead>
          <tbody>
            {Object.entries(FEATURE_NAMES).map(([f, name]) => (
              <tr key={f}><td>{name}</td>{(Object.keys(PLANS) as PlanId[]).map((id) => (
                <td key={id}>{PLANS[id].features[f as keyof typeof FEATURE_NAMES] ? "●" : <span className="sub">–</span>}</td>
              ))}</tr>
            ))}
          </tbody>
        </table>
        <p className="sub small" style={{ marginTop: 8 }}>요금제 변경과 크레딧 충전은 계좌이체 확인 후 운영자가 바로 반영해 드려요.</p>
      </div>
    </>
  );
}
