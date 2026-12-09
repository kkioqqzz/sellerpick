import { CARRIERS } from "@/lib/orders";

/** 택배사 + 송장번호 한 줄 입력. action 은 바인딩된 서버 액션. */
export function TrackingForm({ action, carrier, tracking }: { action: (f: FormData) => Promise<void>; carrier?: string | null; tracking?: string | null }) {
  return (
    <form action={action} className="inline" style={{ flexWrap: "nowrap" }}>
      <select name="carrier" defaultValue={carrier ?? ""} required aria-label="택배사" style={{ flex: "0 0 112px", paddingRight: 8 }}>
        <option value="" disabled>택배사</option>
        {CARRIERS.map((c) => <option key={c}>{c}</option>)}
      </select>
      <input name="tracking" defaultValue={tracking ?? ""} placeholder="송장번호" inputMode="numeric" required aria-label="송장번호" />
      <button className="btn" style={{ flex: "none" }}>{tracking ? "고치기" : "송장 넣기"}</button>
    </form>
  );
}

export const fmtTracking = (t: string) => t.replace(/(.{4})(?=.)/g, "$1 ");
