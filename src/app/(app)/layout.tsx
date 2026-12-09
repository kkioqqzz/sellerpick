import Link from "next/link";
import type { ReactNode } from "react";
import { requireSeller } from "@/lib/auth";
import { logOutAction } from "../actions";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const s = await requireSeller();
  return (
    <div className="shell">
      <nav className="side" aria-label="메뉴">
        <Link className="brand" href="/"><img src="/logo.svg" alt="" /><span>셀러<b>픽</b></span></Link>
        <Link className="nav" href="/">홈</Link>
        <Link className="nav" href="/orders">주문</Link>
        <Link className="nav" href="/products">상품</Link>
        <Link className="nav" href="/suppliers">공급사</Link>
        <Link className="nav" href="/credits">크레딧</Link>
        <Link className="nav" href="/settings">설정</Link>
        <form action={logOutAction}>
          <p className="sub small" style={{ padding: "0 12px 8px" }}>{s.name}</p>
          <button className="btn link" style={{ padding: "0 12px" }}>로그아웃</button>
        </form>
      </nav>
      <main className="main">{children}</main>
    </div>
  );
}
