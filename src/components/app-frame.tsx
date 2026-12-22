"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { I, type IconName } from "./icons";

const TABS: [string, IconName, string][] = [
  ["/", "home", "홈"], ["/orders", "box", "주문"], ["/cs", "chat", "AI 상담"], ["/products", "doc", "상품"], ["/more", "menu", "더보기"],
];
// 더보기 아래 화면들은 더보기 탭을 켠다
const MORE = ["/more", "/suppliers", "/credits", "/settings", "/automation", "/admin", "/settlement", "/margin", "/invite"];

/** 아래 떠 있는 탭 5개. alarms 에 든 탭엔 빨간 세모가 뜬다. */
export function Tabs({ alarms }: { alarms: string[] }) {
  const path = usePathname();
  const current = (href: string) =>
    href === "/" ? path === "/" : href === "/more" ? MORE.some((m) => path.startsWith(m)) : path.startsWith(href);
  return (
    <nav className="tabs" aria-label="메뉴">
      {TABS.map(([href, icon, label]) => (
        <Link key={href} href={href} aria-current={current(href) ? "page" : undefined}>
          <I name={icon} />{label}
          {alarms.includes(href) && <span className="alarm" aria-label="확인할 일 있음" />}
        </Link>
      ))}
    </nav>
  );
}

/** 토글 스위치. autoSubmit 이면 바꾸는 즉시 감싼 폼을 보낸다(저장 버튼 없이). */
export function Toggle({ name, defaultChecked, label, autoSubmit, disabled }: {
  name: string; defaultChecked: boolean; label: string; autoSubmit?: boolean; disabled?: boolean;
}) {
  return (
    <span className="tg">
      <input type="checkbox" role="switch" name={name} aria-label={label} defaultChecked={defaultChecked} disabled={disabled}
        onChange={autoSubmit ? (e) => e.currentTarget.form?.requestSubmit() : undefined} />
      <i />
    </span>
  );
}
