import Link from "next/link";
import { requireSeller } from "@/lib/auth";
import { withSeller } from "@/lib/db";
import { discounted, firstDiscount } from "@/lib/payouts";
import { PLANS, type PlanId } from "@/lib/plans";
import { FORMS, PLATFORMS, appReady, type KeyPlatform } from "@/lib/market-base";
import { deleteAccountAction, planRequestAction, saveMarketAction, saveTemuAction } from "../../actions";
import { Flash, Top, won, type Search } from "@/components/ui";
import { PendingBilling } from "@/components/billing";
import { PLAN_MONTHS } from "@/lib/billing";
import { Toggle } from "@/components/app-frame";

const FEATURE_NAMES = { detailPage: "상세페이지 자동 생성", orderSync: "판매처 주문 수집", approvalOrder: "공급처별 발주서", autoOrder: "시간 맞춘 자동 발주", autoPay: "공급사 자동 지급" };

export default async function Settings({ searchParams }: { searchParams: Search }) {
  const s = await requireSeller();
  const conns = await withSeller(s.id, (tx) => tx`select * from store_connections`);
  const conn = conns.find((c) => c.platform === "temu");
  const off = await firstDiscount(s.id);
  const testMode = conn?.test_mode ?? true;
  return (
    <>
      <Top title="판매처 연결·요금제" back="/more" />
      <Flash searchParams={searchParams} ok={{ saved: "저장했어요.", asked: "신청했어요. 아래 계좌로 보내 주시면 확인하고 켜 드려요." }} />
      <PendingBilling sellerId={s.id} back="/settings" />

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

      {(Object.keys(FORMS) as KeyPlatform[]).map((p) => <MarketCard key={p} id={p} conn={conns.find((c) => c.platform === p)} />)}
      <div className="card">
        <h2>다른 판매처</h2>
        <p className="sub small">롯데온·SSG·오늘의집처럼 목록에 없는 곳은 연결 없이 써요. 판매처에서 받은 주문 엑셀을 <Link href="/orders#import">주문 화면</Link>에 올리면 발주서로 묶이고, 송장 파일도 받을 수 있어요.</p>
      </div>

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
            <tr><td>AI 상담 답(한 달)</td>{(Object.keys(PLANS) as PlanId[]).map((id) => <td key={id}>{PLANS[id].csAnswers.toLocaleString("ko-KR")}번</td>)}</tr>
          </tbody>
        </table>
        <p className="sub small" style={{ marginTop: 8 }}>
          {s.plan_until && `지금 요금제는 ${new Date(s.plan_until).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" })}까지예요. 그 뒤엔 무료로 바뀌고 자동 발주·지급도 멈춰요. `}
        </p>
        <form action={planRequestAction}>
          <div className="picks">
            {(["standard", "pro"] as const).map((id) => <label key={id}><input type="radio" name="plan" value={id} defaultChecked={id === (s.plan === "pro" ? "pro" : "standard")} required /><span><b>{PLANS[id].name}</b><small>월 {won(PLANS[id].priceKrw)}</small></span></label>)}
          </div>
          <div className="grid2">
            <div><label htmlFor="months">기간</label><select id="months" name="months" defaultValue={1}>{PLAN_MONTHS.map((m) => <option key={m} value={m}>{m}개월</option>)}</select></div>
            <div><label htmlFor="depositor">입금자 이름</label><input id="depositor" name="depositor" autoComplete="name" maxLength={30} required /></div>
          </div>
          <button className="btn primary block" style={{ marginTop: 16 }} disabled={!process.env.BANK_ACCOUNT}>{process.env.BANK_ACCOUNT ? "계좌이체로 신청" : "입금 계좌 준비 중"}</button>
          <p className="hint">부가세가 들어 있는 금액이고 자동으로 연장되지 않아요. 쓰던 요금제가 남아 있으면 남은 날만큼 새 요금제 기간에 더해 드려요. 유료 기능을 쓰면 쓴 만큼 빼고, 7일이 지나면 남은 금액의 10%도 빼고 환불해요. 무료 요금제로 먼저 써 보세요. <a href="/refund">환불 규정</a></p>
        </form>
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

/** 판매처 연결 카드. 접어 두고 필요한 곳만 연다. 비밀값은 저장돼 있으면 비워 둬도 그대로 둔다. */
function MarketCard({ id, conn }: { id: KeyPlatform; conn: any }) {
  const { how, fields, ip, pending } = FORMS[id];
  const open = appReady(id);
  const saved = !!conn?.creds_enc, live = saved && !conn.test_mode, bad = open && !!conn?.last_sync_error;
  return (
    <details className="card fold" id={id} open={bad}>
      <summary><b>{PLATFORMS[id]}</b>
        <span className={`dot ${bad ? "red" : open && live ? "green" : ""}`}>{bad ? "확인 필요" : !open ? "주문 엑셀" : live ? "연결됨" : saved ? "테스트 모드" : "연결 전"}</span></summary>
      {bad && <div className="alert">{conn.last_sync_error}</div>}
      {!open ? <p className="sub small">{pending}. <Link href="/orders#import">주문 엑셀 올리기</Link></p> : (
        <form action={saveMarketAction.bind(null, id)}>
          <p className="sub small">{how} 키는 암호화해서 저장하고, 테스트 모드를 끄면 저장 전에 맞는지 확인해요.</p>
          {ip && <p className="sub small" style={{ marginTop: 8 }}>{process.env.SERVER_IPS
            ? <>판매처의 허용 IP 칸에 <b>{process.env.SERVER_IPS}</b>를 넣어야 주문을 가져올 수 있어요.</>
            : "판매처에 셀러픽 서버 IP를 등록해야 해요. IP는 고객센터에서 알려 드려요."}</p>}
          {fields.map((f) => (
            <div key={f.name}>
              <label htmlFor={`${id}-${f.name}`}>{f.label} {f.env && process.env[f.env] ? "(비우면 셀러픽 키 사용)" : f.secret && saved && "(바꿀 때만 입력)"}</label>
              <input id={`${id}-${f.name}`} name={f.name} type={f.secret ? "password" : "text"} autoComplete="off" />
            </div>
          ))}
          <label htmlFor={`${id}-days`}>발송 소요일</label>
          <input id={`${id}-days`} name="shipmentLimitDay" inputMode="numeric" defaultValue={conn?.shipment_limit_day ?? 2} />
          <label className="switch-card" style={{ marginTop: 20 }}>
            <span className="t"><b>테스트 모드</b><small>켜 두면 이 판매처의 주문을 가져오거나 송장을 보내지 않아요</small></span>
            <Toggle name="testMode" label={`${PLATFORMS[id]} 테스트 모드`} defaultChecked={conn?.test_mode ?? true} />
          </label>
          <button className="btn primary block" style={{ marginTop: 20 }}>저장</button>
        </form>
      )}
    </details>
  );
}
