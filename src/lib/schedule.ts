import { kstDay } from "./market-base";

// 자동 발주 시각 계산. 시각은 모두 한국 시각 'HH:MM'.

export const TIME_SLOTS = Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
export const MAX_TIMES = 3;

/** 폼에서 온 시각들: 30분 단위만, 겹침 빼고, 3개까지. */
export const cleanTimes = (v: string[]) => [...new Set(v.filter((t) => TIME_SLOTS.includes(t)))].sort().slice(0, MAX_TIMES);

// 평일에 걸린 공휴일(2027년 월력요항). shortcut: 해마다 손으로 넣는다. 2028년 것은 2027년 여름 월력요항이 나오면 추가.
const HOLIDAYS = new Set([
  "2026-12-25", "2027-01-01", "2027-02-08", "2027-02-09", "2027-03-01", "2027-05-03", "2027-05-05", "2027-05-13", "2027-07-19", "2027-08-16",
  "2027-09-14", "2027-09-15", "2027-09-16", "2027-10-04", "2027-10-11", "2027-12-27",
]);
export const isDayOff = (d: Date) => {
  const day = kstDay(d), wd = new Date(`${day}T00:00:00Z`).getUTCDay();
  return wd === 0 || wd === 6 || HOLIDAYS.has(day);
};

/** 지금 보내야 하는 시각이 있으면 그 시각. 정기 실행이 늦거나 메일이 실패해도 2시간 안에는 따라잡는다. */
export function dueSlot(times: string[], skipHolidays: boolean, last: Date | null, now = new Date()): Date | null {
  if (skipHolidays && isDayOff(now)) return null;
  const slots = times.map((t) => new Date(`${kstDay(now)}T${t}:00+09:00`)).filter((t) => t <= now && +now - +t < 72e5 && (!last || last < t));
  return slots.length ? new Date(Math.max(...slots.map(Number))) : null;
}
