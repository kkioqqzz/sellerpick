import { redirect } from "next/navigation";

// 서버 액션들이 같이 쓰는 폼 도우미.

// 한국어로 쓴 오류(우리가 셀러에게 보여 주려고 만든 것)만 그대로 보여 주고, 나머지는 기록만 한다.
export function userMessage(e: unknown) {
  const msg = e instanceof Error ? e.message : "";
  if (/[가-힣]/.test(msg)) return msg;
  console.error(e);
  return "문제가 생겼어요. 잠시 후 다시 해 주세요.";
}

export async function attempt(failTo: string | ((e: unknown) => string), fn: () => Promise<string>) {
  let to: string;
  try {
    to = await fn();
  } catch (e) {
    const back = typeof failTo === "string" ? failTo : failTo(e);
    const [path, hash] = back.split("#");
    redirect(`${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(userMessage(e))}${hash ? `#${hash}` : ""}`);
  }
  redirect(to);
}

export const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
export const int = (f: FormData, k: string) => {
  const v = str(f, k).replace(/[^\d]/g, "");
  return v ? Math.min(Number(v), 1_000_000_000) : null;
};
