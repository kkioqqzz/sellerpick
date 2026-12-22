import type { ReactNode } from "react";
import { requireSeller } from "@/lib/auth";
import { withSeller } from "@/lib/db";
import { unreadHandoffs } from "@/lib/cs";
import { Tabs } from "@/components/app-frame";
import { Coach } from "@/components/coach";

// 원래 앱 틀: 가운데 한 줄 화면 + 아래 탭 5개(홈·주문·AI 상담·상세페이지·더보기).
export default async function AppLayout({ children }: { children: ReactNode }) {
  const s = await requireSeller();
  const [unread, [o]] = await Promise.all([
    unreadHandoffs(s.id),
    withSeller(s.id, (tx) => tx`
      select count(*) filter (where o.status = 'new')::int + count(*) filter (where po.status = 'push_failed')::int as n
      from orders o left join purchase_orders po on po.order_id = o.id`),
  ]);
  const alarms = [...(o.n > 0 ? ["/orders"] : []), ...(unread > 0 ? ["/cs"] : [])];
  return (
    <div className="app">
      <main className="screen">{children}</main>
      <Tabs alarms={alarms} />
      <Coach />
    </div>
  );
}
