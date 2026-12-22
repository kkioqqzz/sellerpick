import { requireSeller } from "@/lib/auth";
import { withSeller } from "@/lib/db";
import { discounted, firstDiscount } from "@/lib/payouts";
import { PLANS, type PlanId } from "@/lib/plans";
import { saveTemuAction } from "../../actions";
import { Flash, Top, won, type Search } from "@/components/ui";
import { Toggle } from "@/components/app-frame";

const FEATURE_NAMES = { detailPage: "상세페이지 자동 생성", orderSync: "테무 주문 수집", approvalOrder: "발주 (승인 후 전송)", autoOrder: "자동 발주", autoPay: "공급사 자동 지급" };

export default async function Settings({ searchParams }: { searchParams: Search }) {
  const s = await requireSeller();
  const [conn] = await withSeller(s.id, (tx) => tx`select * from store_connections where seller_id = ${s.id} and platform = 'temu'`);
  const off = await firstDiscount(s.id);
  const testMode = conn?.test_mode ?? true;
  return (
    <>
      <Top title="테무 연결·요금제" back="/more" />
      <Flash searchParams={searchParams} ok={{ saved: "저장했어요." }} />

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
        <label className="switch-card" style={{ marginTop: 20 }}>
          <span className="t"><b>테스트 모드</b><small>켜 두면 실제 테무에는 올리지 않고 흐름만 확인해요</small></span>
          <Toggle name="testMode" label="테스트 모드" defaultChecked={testMode} />
        </label>
        <button className="btn primary block" style={{ marginTop: 20 }}>저장</button>
      </form>

      <div className="card" id="plans">
        <h2>요금제</h2>
        {off > 0 && <div className="note">추천 코드가 적용됐어요. 유료 요금제 첫 결제(한 달)를 {off}% 할인해 드려요.</div>}
        <table>
          <thead><tr><th>기능</th>{(Object.keys(PLANS) as PlanId[]).map((id) => <th key={id}>{PLANS[id].name}{id === s.plan && " (지금)"}<br />{off > 0 && id !== "free" ? <><s className="sub">{won(PLANS[id].priceKrw)}</s><br />{won(discounted(PLANS[id].priceKrw, off))}</> : won(PLANS[id].priceKrw)}</th>)}</tr></thead>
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
