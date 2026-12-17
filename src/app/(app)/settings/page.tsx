import { requireSeller } from "@/lib/auth";
import { withSeller } from "@/lib/db";
import { PLANS, type PlanId } from "@/lib/plans";
import { deleteAccountAction, saveTemuAction } from "../../actions";
import { Flash, Top, won, type Search } from "@/components/ui";
import { Toggle } from "@/components/app-frame";

const FEATURE_NAMES = { detailPage: "상세페이지 자동 생성", orderSync: "테무 주문 수집", approvalOrder: "발주 (승인 후 전송)", autoOrder: "자동 발주", autoPay: "공급사 자동 지급" };

export default async function Settings({ searchParams }: { searchParams: Search }) {
  const s = await requireSeller();
  const [conn] = await withSeller(s.id, (tx) => tx`select * from store_connections where seller_id = ${s.id} and platform = 'temu'`);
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
        <p className="sub small" style={{ marginTop: 8 }}>
          {s.plan_until && `지금 요금제는 ${new Date(s.plan_until).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" })}까지예요. 그 뒤엔 무료로 바뀌고 자동 발주·지급도 멈춰요. `}
          요금제 변경과 크레딧 충전은 계좌이체 확인 후 운영자가 바로 반영해 드려요.
        </p>
      </div>

      <details className="card" id="delete">
        <summary>탈퇴하기</summary>
        <form action={deleteAccountAction}>
          <p className="sub small">상품·상세페이지·주문·공급사·상담 기록과 남은 크레딧이 모두 지워지고 되돌릴 수 없어요. 공급사에 미리 보낸 예치금은 공급사와 직접 정리해 주세요.</p>
          <label htmlFor="delPw">비밀번호</label>
          <input id="delPw" name="password" type="password" autoComplete="current-password" required />
          <label htmlFor="delConfirm">확인을 위해 &apos;탈퇴&apos;라고 적어 주세요</label>
          <input id="delConfirm" name="confirm" autoComplete="off" required />
          <button className="btn block" style={{ marginTop: 16 }}>모든 데이터 지우고 탈퇴</button>
        </form>
      </details>
    </>
  );
}
