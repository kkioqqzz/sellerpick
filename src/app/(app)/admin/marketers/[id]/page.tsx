import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { SOURCES, marketerById, signupsForAdmin } from "@/lib/marketers";
import { sourceStats } from "@/lib/payouts";
import { CopyButton } from "@/components/copy";
import { MonthNav, pickMonth } from "@/components/month-nav";
import { SourceTable } from "@/components/source-table";
import { Flash, Top, won, type Search } from "@/components/ui";
import { excludeSignupAction, marketerActiveAction, marketerDiscountAction, reissueSetupAction } from "../actions";

export default async function AdminMarketer({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Search }) {
  await requireAdmin();
  const { id } = await params;
  const m = await marketerById(id);
  if (!m) notFound();
  const month = pickMonth((await searchParams).m);
  const [sources, signups] = await Promise.all([sourceStats(id, month), signupsForAdmin(id)]);
  const [forId, token] = ((await cookies()).get("sp_setup")?.value ?? "").split(".");
  const base = process.env.APP_URL ?? "";
  const setup = forId === id && token ? `${base}/m/start/${token}` : null;
  return (
    <>
      <Top title={m.name} back="/admin/marketers" />
      <Flash searchParams={searchParams} ok={{ made: "링크를 만들었어요.", reset: "비밀번호 정하는 링크를 새로 만들었어요.", discounted: "할인율을 바꿨어요. 앞으로 가입하는 셀러부터 적용돼요.", on: "다시 켰어요.", off: "멈췄어요. 새 클릭과 가입이 잡히지 않아요.", changed: "바꿨어요. 이미 확정한 정산은 그대로예요." }} />
      {setup && (
        <div className="card">
          <h2>마케터에게 보낼 시작 링크</h2>
          <p className="sub small">이 링크에서 비밀번호를 정하면 패널이 열려요. 7일 안에 한 번만 쓸 수 있고, 10분 뒤에는 여기서 안 보여요.</p>
          <div className="inline" style={{ marginTop: 12 }}><input readOnly value={setup} aria-label="시작 링크" /><CopyButton text={setup} /></div>
        </div>
      )}
      <div className="card">
        <label htmlFor="link" style={{ marginTop: 0 }}>전용 링크 · 추천 코드 {m.code}</label>
        <div className="inline"><input id="link" readOnly value={`${base}/r/${m.code}`} /><CopyButton text={`${base}/r/${m.code}`} /></div>
        <p className="hint">{m.fixed_rate == null ? "수수료율 기본 단계" : `수수료율 ${m.fixed_rate}% 고정`} · {m.has_password ? "패널 사용 중" : "아직 비밀번호를 안 정했어요"}</p>
        <form action={marketerDiscountAction.bind(null, id)}>
          <label htmlFor="discount">셀러 할인율 % (첫 요금제 결제)</label>
          <div className="inline"><input id="discount" name="discount" inputMode="numeric" maxLength={2} defaultValue={m.discount_pct} /><button className="btn">바꾸기</button></div>
        </form>
        <div className="actions">
          <form action={reissueSetupAction.bind(null, id)}><button className="btn sm">비밀번호 링크 새로 만들기</button></form>
          <form action={marketerActiveAction.bind(null, id, !m.active)}><button className="btn sm">{m.active ? "링크 멈추기" : "다시 켜기"}</button></form>
        </div>
      </div>
      <div className="card"><div className="top"><h2 style={{ flex: 1, margin: 0 }}>SNS별 성과</h2><MonthNav month={month} path={`/admin/marketers/${id}`} /></div><SourceTable rows={sources} /></div>
      <div className="sec"><h2>가입한 셀러 <small>{signups.length}명</small></h2>
        <div className="panel">
          {signups.length === 0 && <div className="sub">아직 없어요.</div>}
          {signups.map((s) => (
            <div key={s.seller_id} className="row">
              <span className="t"><b>{s.name ?? "탈퇴한 셀러"} <span className="sub small">{s.email}</span></b>
                <small>{SOURCES[s.source]} · {new Date(s.created_at).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" })} 가입 · 낸 돈 {won(s.paid_krw)}{s.excluded && " · 정산에서 뺌"}</small></span>
              <form action={excludeSignupAction.bind(null, id, s.seller_id, !s.excluded)}><button className="btn sm">{s.excluded ? "다시 넣기" : "정산에서 빼기"}</button></form>
            </div>
          ))}
        </div>
        <p className="hint">마케터 본인이나 가족 계정, 거짓 가입이면 빼 주세요. 마케터에게는 셀러 이름과 이메일이 보이지 않아요.</p>
      </div>
    </>
  );
}
