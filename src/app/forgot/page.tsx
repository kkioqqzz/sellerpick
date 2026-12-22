import Link from "next/link";
import { forgotAction } from "../actions";
import { Flash, type Search } from "@/components/ui";

export default function Forgot({ searchParams }: { searchParams: Search }) {
  return (
    <main className="auth">
      <form className="card" action={forgotAction}>
        <a className="brand" href="/"><img src="/logo.svg" alt="" /><span>셀러<b>픽</b></span></a>
        <h1>비밀번호 찾기</h1>
        <p className="sub">가입한 이메일로 새 비밀번호를 정하는 링크를 보내 드려요</p>
        <Flash searchParams={searchParams} ok={{ sent: "가입된 이메일이면 링크를 보냈어요. 메일함(스팸함도)을 확인해 주세요. 링크는 1시간 동안 열려요." }} />
        <label htmlFor="email">이메일</label>
        <input id="email" name="email" type="email" autoComplete="email" required />
        <button className="btn primary">링크 받기</button>
        <p className="sub small" style={{ marginTop: 16 }}><Link href="/login">로그인으로 돌아가기</Link></p>
      </form>
    </main>
  );
}
