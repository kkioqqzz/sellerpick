import type { ReactNode } from "react";
import { requireMarketer } from "@/lib/marketers";
import { marketerLogOutAction } from "../actions";
import { MarketerNav } from "@/components/marketer-nav";

export default async function PanelLayout({ children }: { children: ReactNode }) {
  await requireMarketer();
  return (
    <>
      <header className="bar"><div>
        <a className="logo" href="/m"><img src="/logo-violet.svg" alt="" />셀러픽 <small>마케터</small></a>
        <MarketerNav />
        <form action={marketerLogOutAction}><button className="btn link">로그아웃</button></form>
      </div></header>
      <main>{children}</main>
    </>
  );
}
