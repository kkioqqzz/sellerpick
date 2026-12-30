import Link from "next/link";
import { logInAction } from "../actions";
import { LegalFooter } from "@/components/legal";
import { Flash, type Search } from "@/components/ui";

export default function Login({ searchParams }: { searchParams: Search }) {
  return (
    <main className="auth">
      <form className="card" action={logInAction}>
        <a className="brand" href="/"><img src="/logo.svg" alt="" /><span>셀러<b>픽</b></span></a>
        <h1>로그인</h1>
        <p className="sub">전국 위탁판매 셀러들의 어시스턴트</p>
        <Flash searchParams={searchParams} ok={{ reset: "비밀번호를 바꿨어요.", deleted: "탈퇴했어요. 그동안 고마웠어요." }} />
        <label htmlFor="email">이메일</label>
        <input id="email" name="email" type="email" autoComplete="email" required />
        <label htmlFor="password">비밀번호</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required />
        <button className="btn primary">로그인</button>
        <p className="sub small" style={{ marginTop: 16 }}>처음이세요? <Link href="/signup">가입하기</Link> · <Link href="/forgot">비밀번호 찾기</Link></p>
      </form>
      <LegalFooter />
    </main>
  );
}
