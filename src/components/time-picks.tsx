import { MAX_TIMES, TIME_SLOTS } from "@/lib/schedule";

/** 발주 시각 고르기(30분 단위, 3개까지). */
export function TimePicks({ value }: { value: string[] }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${MAX_TIMES}, minmax(0, 1fr))`, gap: 8 }}>
      {Array.from({ length: MAX_TIMES }, (_, i) => (
        <select key={i} name="time" defaultValue={value[i] ?? ""} aria-label={`발주 시각 ${i + 1}`} style={{ paddingRight: 8 }}>
          <option value="">안 씀</option>
          {TIME_SLOTS.map((t) => <option key={t}>{t}</option>)}
        </select>
      ))}
    </div>
  );
}
