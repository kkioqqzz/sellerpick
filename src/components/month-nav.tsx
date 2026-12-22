import Link from "next/link";
import { addMonth, isMonth, today } from "@/lib/payouts";

/** 주소의 ?m= 을 읽는다. 없거나 이상하면(앞으로 올 달 포함) 이번 달. */
export const pickMonth = (m: unknown) => (isMonth(m) && m <= today().slice(0, 7) ? m : today().slice(0, 7));

export function MonthNav({ month, path }: { month: string; path: string }) {
  const [y, m] = month.split("-");
  const next = addMonth(month, 1);
  return (
    <nav className="months" aria-label="달 고르기">
      <Link href={`${path}?m=${addMonth(month, -1)}`} aria-label="지난달">‹</Link>
      <b>{y}년 {Number(m)}월</b>
      {next <= today().slice(0, 7) ? <Link href={`${path}?m=${next}`} aria-label="다음 달">›</Link> : <span aria-hidden="true">›</span>}
    </nav>
  );
}
