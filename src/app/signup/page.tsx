import Link from "next/link";
import { signUpAction } from "../actions";
import { Flash, type Search } from "@/components/ui";
import { SIGNUP_BONUS_CREDITS } from "@/lib/plans";

export default function SignUp({ searchParams }: { searchParams: Search }) {
  return (
    <main className="auth">
      <form className="card" action={signUpAction}>
        <a className="brand" href="/"><img src="/logo.svg" alt="" /><span>셀러<b>픽</b></span></a>
        <h1>가입하기</h1>
        <p className="sub">가입하면 상세페이지 {SIGNUP_BONUS_CREDITS}개를 무료로 만들 수 있어요</p>
        <Flash searchParams={searchParams} />
        <label htmlFor="name">상호 또는 이름</label>
        <input id="name" name="name" autoComplete="organization" required />
        <label htmlFor="email">이메일</label>
        <input id="email" name="email" type="email" autoComplete="email" required />
        <label htmlFor="password">비밀번호 (8자 이상)</label>
        <input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
        <button className="btn primary">가입하고 시작하기</button>
        <p className="sub small" style={{ marginTop: 16 }}>이미 가입했어요 · <Link href="/login">로그인</Link></p>
      </form>
    </main>
  );
}
