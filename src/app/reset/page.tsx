import Link from "next/link";
import { resetAction } from "../actions";
import { Flash, type Search } from "@/components/ui";

export default async function Reset({ searchParams }: { searchParams: Search }) {
  const token = String((await searchParams).token ?? "").slice(0, 100);
  return (
    <main className="auth">
      <form className="card" action={resetAction.bind(null, token)}>
        <a className="brand" href="/"><img src="/logo.svg" alt="" /><span>셀러<b>픽</b></span></a>
        <h1>새 비밀번호</h1>
        <p className="sub">바꾸면 다른 기기에서는 로그아웃돼요</p>
        <Flash searchParams={searchParams} />
        <label htmlFor="password">새 비밀번호 (8자 이상)</label>
        <input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
        <button className="btn primary">바꾸고 로그인</button>
        <p className="sub small" style={{ marginTop: 16 }}><Link href="/forgot">링크 다시 받기</Link></p>
      </form>
    </main>
  );
}
