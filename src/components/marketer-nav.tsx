"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function MarketerNav() {
  const path = usePathname();
  return (
    <nav aria-label="메뉴">
      {[["/m", "성과"], ["/m/payouts", "지급 내역"]].map(([href, label]) => (
        <Link key={href} href={href} aria-current={path === href ? "page" : undefined}>{label}</Link>
      ))}
    </nav>
  );
}
