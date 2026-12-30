import type { Recipient } from "./temu";

// 고객 정보는 화면·로그에 가린 값만 쓴다. 원본은 암호화해서 공급사 전달 때만 푼다.
export function maskName(n: string) {
  const s = [...n.trim()];
  if (s.length <= 1) return s.join("");
  if (s.length === 2) return s[0] + "*";
  return s[0] + "*".repeat(s.length - 2) + s[s.length - 1];
}

export function maskPhone(p: string) {
  const d = p.replace(/\D/g, "").replace(/^82(?=1)/, "0"); // +82 10… → 010…
  return d.length >= 8 ? `${d.slice(0, 3)}-****-${d.slice(-4)}` : "****";
}

export const maskAddress = (a: string) => a.trim().split(/\s+/).slice(0, 2).join(" ") + " …";

export const maskRecipient = (r: Recipient) => `${maskName(r.name)} · ${maskPhone(r.phone)} · ${maskAddress(r.address)}`;
