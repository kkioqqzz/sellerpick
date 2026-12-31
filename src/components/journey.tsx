import type { Journey } from "@/lib/marketers";
import { SOURCES } from "@/lib/marketers";

const day = (d: Date | string) => new Date(d).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric" });

/** 한 사람이 지나온 길 한 줄. */
export function JourneyLine({ j }: { j: Journey }) {
  const steps = [
    j.clicked_at && `클릭 ${day(j.clicked_at)}`, `가입 ${day(j.joined_at)}`, j.used_at && `첫 사용 ${day(j.used_at)}`,
    j.first_paid && `첫 결제 ${day(j.first_paid)}`, j.pays > 1 && `결제 ${j.pays}번째 ${day(j.last_paid!)}`,
  ].filter(Boolean);
  return <small className="wrap">{SOURCES[j.source]} · {steps.map((t, i) => <span key={i} style={{ whiteSpace: "nowrap" }}>{i > 0 && "→ "}{t} </span>)}</small>;
}
