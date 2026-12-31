import Link from "next/link";
import { cookies } from "next/headers";
import { signUpAction } from "../actions";
import { Flash, type Search } from "@/components/ui";
import { LegalFooter } from "@/components/legal";
import { REF_COOKIE, marketerReferral } from "@/lib/marketers";
import { CREDIT_COST, INVITE, PLANS, SIGNUP_BONUS_CREDITS } from "@/lib/plans";

export default async function SignUp({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  const code = String(q.code ?? "").slice(0, 20), ref = String(q.r ?? "").slice(0, 36);
  const referred = await marketerReferral(code, [ref, (await cookies()).get(REF_COOKIE)?.value]);
  return (
    <main className="auth">
      <form className="card" action={signUpAction}>
        <a className="brand" href="/"><img src="/logo.svg" alt="" /><span>셀러<b>픽</b></span></a>
        <h1>가입하기</h1>
        <p className="sub">가입하면 첫 달에 상세페이지 {(SIGNUP_BONUS_CREDITS + PLANS.free.monthlyCredits) / CREDIT_COST.detailPage}개를 무료로 만들 수 있어요</p>
        <Flash searchParams={searchParams} />
        {ref && <input type="hidden" name="ref" value={ref} />}
        <label htmlFor="name">상호 또는 이름</label>
        <input id="name" name="name" autoComplete="organization" required />
        <label htmlFor="email">이메일</label>
        <input id="email" name="email" type="email" autoComplete="email" required />
        <label htmlFor="password">비밀번호 (8자 이상)</label>
        <input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
        <label htmlFor="invite">초대·추천 코드 (있으면)</label>
        <input id="invite" name="invite" defaultValue={code || referred?.code} autoCapitalize="characters" autoComplete="off" maxLength={20} />
        <p className="hint">친구 초대 코드로 가입하면 상세페이지 {INVITE.invitee / CREDIT_COST.detailPage}개분({INVITE.invitee} 크레딧)을 더 드려요</p>
        {referred && <p className="hint">추천 코드 {referred.code}가 적용돼요.{referred.discount > 0 && ` 유료 요금제 첫 결제를 ${referred.discount}% 할인해 드려요.`} 결제하시면 소개한 마케터에게 수수료가 가요.</p>}
        <label className="check"><input type="checkbox" name="agreeTerms" required /><span>만 14세 이상이고 <Link href="/terms" target="_blank">이용약관</Link>에 동의해요 (필수)</span></label>
        <label className="check"><input type="checkbox" name="agreePrivacy" required /><span>가입과 서비스 이용을 위해 이메일, 비밀번호, 상호를 모으고 탈퇴할 때까지 보관하는 데 동의해요 (필수) <Link href="/privacy" target="_blank">자세히</Link></span></label>
        <button className="btn primary">가입하고 시작하기</button>
        <p className="sub small" style={{ marginTop: 16 }}>이미 가입했어요 · <Link href="/login">로그인</Link></p>
      </form>
      <LegalFooter />
    </main>
  );
}
