import Link from "next/link";
import { signUpAction } from "../actions";
import { Flash, type Search } from "@/components/ui";
import { CREDIT_COST, INVITE, PLANS, SIGNUP_BONUS_CREDITS } from "@/lib/plans";

export default async function SignUp({ searchParams }: { searchParams: Search }) {
  const code = String((await searchParams).code ?? "").slice(0, 20);
  return (
    <main className="auth">
      <form className="card" action={signUpAction}>
        <a className="brand" href="/"><img src="/logo.svg" alt="" /><span>셀러<b>픽</b></span></a>
        <h1>가입하기</h1>
        <p className="sub">가입하면 첫 달에 상세페이지 {(SIGNUP_BONUS_CREDITS + PLANS.free.monthlyCredits) / CREDIT_COST.detailPage}개를 무료로 만들 수 있어요</p>
        <Flash searchParams={searchParams} />
        <label htmlFor="name">상호 또는 이름</label>
        <input id="name" name="name" autoComplete="organization" required />
        <label htmlFor="email">이메일</label>
        <input id="email" name="email" type="email" autoComplete="email" required />
        <label htmlFor="password">비밀번호 (8자 이상)</label>
        <input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
        <label htmlFor="invite">초대 코드 (있으면)</label>
        <input id="invite" name="invite" defaultValue={code} autoCapitalize="characters" autoComplete="off" maxLength={20} />
        <p className="hint">초대 코드로 가입하면 상세페이지 {INVITE.invitee / CREDIT_COST.detailPage}개분({INVITE.invitee} 크레딧)을 더 드려요</p>
        <button className="btn primary">가입하고 시작하기</button>
        <p className="sub small" style={{ marginTop: 16 }}>이미 가입했어요 · <Link href="/login">로그인</Link></p>
      </form>
    </main>
  );
}
