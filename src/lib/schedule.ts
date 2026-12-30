import { kstDay } from "./market-base";

// 자동 발주 시각 계산. 시각은 모두 한국 시각 'HH:MM'.

export const TIME_SLOTS = Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
export const MAX_TIMES = 3;

/** 폼에서 온 시각들: 30분 단위만, 겹침 빼고, 3개까지. */
export const cleanTimes = (v: string[]) => [...new Set(v.filter((t) => TIME_SLOTS.includes(t)))].sort().slice(0, MAX_TIMES);

// shortcut: 선거일은 규칙으로 못 구해 직접 적는다. 새 선거일이나 임시공휴일이 정해지면 추가.
const EXTRA_DAYS = ["2028-04-12"];
const lunar = new Intl.DateTimeFormat("en-u-ca-dangi", { timeZone: "UTC", month: "numeric", day: "numeric" });
const plus = (day: string, n: number) => new Date(+new Date(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const years = new Map<string, Set<string>>();

/** 그해 공휴일. 음력 명절과 대체공휴일까지 규칙(관공서의 공휴일에 관한 규정)으로 계산한다. */
export function holidaysOf(year: string): Set<string> {
  const hit = years.get(year);
  if (hit) return hit;
  const off = new Set([`${year}-01-01`, `${year}-06-06`, ...EXTRA_DAYS]), moved: string[] = [];
  const add = (day: string, sat = true) => {
    if (off.has(day) || weekday(day) === 0 || (sat && weekday(day) === 6)) moved.push(day);
    off.add(day);
  };
  const buddha: string[] = [];
  for (let d = `${year}-01-01`; d.startsWith(year); d = plus(d, 1)) {
    const l = lunar.format(new Date(`${d}T00:00:00Z`));
    if (l === "1/1" || l === "8/15") for (const n of [-1, 0, 1]) add(plus(d, n), false); // 설·추석 연휴는 토요일과 겹쳐도 대체하지 않는다
    if (l === "4/8") buddha.push(d);
  }
  for (const d of [...["03-01", "05-01", "05-05", "07-17", "08-15", "10-03", "10-09", "12-25"].map((x) => `${year}-${x}`), ...buddha]) add(d);
  for (let d of moved.sort()) {
    while (off.has(d) || weekday(d) % 6 === 0) d = plus(d, 1);
    off.add(d);
  }
  years.set(year, off);
  return off;
}
export const isDayOff = (d: Date) => {
  const day = kstDay(d);
  return weekday(day) % 6 === 0 || holidaysOf(day.slice(0, 4)).has(day);
};

/** 지금 보내야 하는 시각이 있으면 그 시각. 정기 실행이 늦거나 메일이 실패해도 2시간 안에는 따라잡는다. */
export function dueSlot(times: string[], skipHolidays: boolean, last: Date | null, now = new Date()): Date | null {
  if (skipHolidays && isDayOff(now)) return null;
  const slots = times.map((t) => new Date(`${kstDay(now)}T${t}:00+09:00`)).filter((t) => t <= now && +now - +t < 72e5 && (!last || last < t));
  return slots.length ? new Date(Math.max(...slots.map(Number))) : null;
}
