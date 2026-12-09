import Link from "next/link";
import type { ReactNode } from "react";
import { isAdmin, requireSeller } from "@/lib/auth";
import { unreadHandoffs } from "@/lib/cs";
import { logOutAction } from "../actions";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const s = await requireSeller();
  const unread = await unreadHandoffs(s.id);
  return (
    <div className="shell">
      <nav className="side" aria-label="메뉴">
        <Link className="brand" href="/"><img src="/logo.svg" alt="" /><span>셀러<b>픽</b></span></Link>
        <Link className="nav" href="/">홈</Link>
        <Link className="nav" href="/orders">주문</Link>
        <Link className="nav" href="/cs">상담{unread > 0 && <span className="badge" aria-label={`답을 기다리는 상담 ${unread}건`}>{unread}</span>}</Link>
        <Link className="nav" href="/products">상품</Link>
        <Link className="nav" href="/suppliers">공급사</Link>
        <Link className="nav" href="/credits">크레딧</Link>
        <Link className="nav" href="/settings">설정</Link>
        {isAdmin(s.email) && <Link className="nav" href="/admin">운영</Link>}
        <form action={logOutAction}>
          <p className="sub small" style={{ padding: "0 12px 8px" }}>{s.name}</p>
          <button className="btn link" style={{ padding: "0 12px" }}>로그아웃</button>
        </form>
      </nav>
      <main className="main">{children}</main>
    </div>
  );
}
