import type { Recipient } from "./temu";

// 도매몰 공통 모양. 모두 도매몰이 내놓은 공식 API 만 쓴다.

export const MALLS = { domeggook: "도매꾹·도매매", ownerclan: "오너클랜" } as const;
export type Mall = keyof typeof MALLS;

export type MallLine = { code: string; option: string; qty: number; recipient: Recipient; shop: string; orderNo: string };
/** 도매몰 상품의 지금 상태. price 는 수량에 따른 개당 값, ship 은 배송비. */
export type MallItem = { selling: boolean; stock: number | null; price: (qty: number) => number | null; ship: (qty: number) => number;
  codes: string[]; // 옵션코드 전부
  min: number; // 이보다 적게는 못 산다
  unit: number; // 이 수의 배수로만 살 수 있다
  /** 옵션코드의 추가금과 재고. 상품에 옵션이 없으면 빈 코드만 되고, 못 사는 옵션은 null. */
  option: (code: string) => { add: number; stock: number | null } | null;
  extra: (r: Pick<Recipient, "postCode" | "address">) => number; // 제주·섬 추가 배송비
};
/** max: 상품값(goods)이나 배송비까지 더한 금액(total)이 이보다 비싸면 넣지 않는다(손해 막기). 상한이 없으면 Infinity. */
export type MallAdapter<C> = {
  connect: (f: { apiKey: string; id: string; pw: string; market: string; ip: string }) => Promise<C>;
  open: (c: C) => Promise<C>; // 쓰기 전에 로그인을 확인하거나 새로 받는다
  order: (c: C, l: MallLine, max: { goods: number; total: number }) => Promise<string>; // 도매몰 주문번호
  item?: (c: C, code: string) => Promise<MallItem>; // 품절·값 오름 확인
  draft?: (c: C, code: string) => Promise<{ title: string; costKrw: number | null; images: string[]; text: string }>; // 상품 가져오기
  track: (c: C, no: string) => Promise<{ canceled: boolean; carrier: string; num: string }>;
};

/** unsure: 주문이 들어갔을 수도 있는 실패(시간 초과, 서버 오류). 다시 보내면 두 번 결제될 수 있다. */
export class MallError extends Error {
  constructor(msg: string, readonly unsure = false) { super(msg); }
}

const n = (v: number) => v.toLocaleString("ko-KR");
/** 상품값·합계가 상한을 넘으면 멈춘다. */
export function assertPrice(mall: string, goods: number, ship: number, max: { goods: number; total: number }) {
  if (goods > max.goods) throw new MallError(`${mall} 상품값이 ${n(goods)}원으로 저장한 공급가보다 비싸요. 상품의 공급가를 고친 뒤 다시 넣어 주세요`);
  if (goods + ship > max.total) throw new MallError(`배송비까지 ${n(goods + ship)}원이라 건별 한도를 넘었어요`);
}

export async function mallFetch(mall: string, url: string, init: RequestInit): Promise<any> {
  let r: Response;
  try { r = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) }); }
  catch { throw new MallError(`${mall}에 연결하지 못했어요`, true); }
  const j = await r.json().catch(() => null);
  if (!j) throw new MallError(`${mall}이 제대로 답하지 않았어요 (${r.status})`, true);
  return { status: r.status, j };
}
