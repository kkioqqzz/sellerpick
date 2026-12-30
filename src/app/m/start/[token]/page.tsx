import Link from "next/link";
import { Flash, type Search } from "@/components/ui";
import { marketerBySetup } from "@/lib/marketers";
import { marketerStartAction } from "../../actions";

// 운영자가 보낸 첫 링크: 비밀번호를 정하면 바로 패널이 열린다.
export default async function MarketerStart({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Search }) {
  const { token } = await params;
  const m = await marketerBySetup(token);
  return (
    <main className="auth">
      {m ? (
        <form className="card" action={marketerStartAction.bind(null, token)}>
          <span className="logo"><img src="/logo-violet.svg" alt="" />셀러픽 마케터</span>
          <h1>{m.name}님, 비밀번호를 정해 주세요</h1>
          <Flash searchParams={searchParams} />
          <label htmlFor="code">추천 코드 (로그인할 때 써요)</label>
          <input id="code" value={m.code} readOnly autoComplete="username" />
          <label htmlFor="password">비밀번호 (8자 이상)</label>
          <input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
          <button className="btn primary">시작하기</button>
        </form>
      ) : (
        <div className="card">
          <span className="logo"><img src="/logo-violet.svg" alt="" />셀러픽 마케터</span>
          <h1>링크가 만료됐어요</h1>
          <p className="sub">이미 비밀번호를 정했다면 <Link href="/m/login">로그인</Link>해 주세요. 아니면 운영자에게 새 링크를 받아 주세요.</p>
        </div>
      )}
    </main>
  );
}
