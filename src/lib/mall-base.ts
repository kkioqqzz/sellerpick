import type { Recipient } from "./temu";

// 도매몰 공통 모양. 모두 도매몰이 내놓은 공식 API 만 쓴다.

export const MALLS = { domeggook: "도매꾹·도매매", ownerclan: "오너클랜" } as const;
export type Mall = keyof typeof MALLS;

export type MallLine = { code: string; option: string; qty: number; recipient: Recipient; shop: string; orderNo: string };
/** max: 자동 주문일 때 상품값이 이보다 비싸면 넣지 않는다(손해 막기). null 이면 확인 안 함. */
export type MallAdapter<C> = {
  connect: (f: { apiKey: string; id: string; pw: string; market: string; ip: string }) => Promise<C>;
  open: (c: C) => Promise<C>; // 쓰기 전에 로그인을 확인하거나 새로 받는다
  order: (c: C, l: MallLine, max: { goods: number; total: number } | null) => Promise<string>; // 도매몰 주문번호
  track: (c: C, no: string) => Promise<{ canceled: boolean; carrier: string; num: string }>;
};

/** unsure: 주문이 들어갔을 수도 있는 실패(시간 초과, 서버 오류). 다시 보내면 두 번 결제될 수 있다. */
export class MallError extends Error {
  constructor(msg: string, readonly unsure = false) { super(msg); }
}

export async function mallFetch(mall: string, url: string, init: RequestInit): Promise<any> {
  let r: Response;
  try { r = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) }); }
  catch { throw new MallError(`${mall}에 연결하지 못했어요`, true); }
  const j = await r.json().catch(() => null);
  if (!j) throw new MallError(`${mall}이 제대로 답하지 않았어요 (${r.status})`, true);
  return { status: r.status, j };
}
