import { Flash, type Search } from "@/components/ui";
import { marketerLogInAction } from "../actions";

export default function MarketerLogin({ searchParams }: { searchParams: Search }) {
  return (
    <main className="auth">
      <form className="card" action={marketerLogInAction}>
        <span className="logo"><img src="/logo-violet.svg" alt="" />셀러픽 마케터</span>
        <h1>로그인</h1>
        <Flash searchParams={searchParams} />
        <label htmlFor="code">추천 코드 (내 링크 끝 글자)</label>
        <input id="code" name="code" autoCapitalize="none" autoComplete="username" required />
        <label htmlFor="password">비밀번호</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required />
        <button className="btn primary">로그인</button>
        <p className="hint">비밀번호를 잊었으면 운영자에게 새 링크를 받아 주세요.</p>
      </form>
    </main>
  );
}
