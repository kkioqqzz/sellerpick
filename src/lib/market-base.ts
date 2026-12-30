import type { Recipient } from "./temu";

// 판매처 공통: 이름, 연결할 때 받는 칸, 주문 모양, 시간·택배사 바꾸기.

export const PLATFORMS = {
  temu: "테무", coupang: "쿠팡", naver: "스마트스토어", toss: "토스쇼핑", gmarket: "G마켓", auction: "옥션",
  elevenst: "11번가", kakao: "카카오톡 스토어", cafe24: "카페24", playauto: "플레이오토", file: "기타 판매처",
} as const;
export type Platform = keyof typeof PLATFORMS;
/** 설정 화면에서 키를 넣어 연결하는 판매처(테무는 토큰, 기타 판매처는 엑셀이라 따로). */
export type KeyPlatform = Exclude<Platform, "temu" | "file">;

type Form = {
  how: string;
  fields: { name: string; label: string; secret?: boolean; env?: string }[]; // env: 비워 두면 셀러픽 앱의 값을 쓴다
  app?: string[];    // 셀러픽 앱 쪽에 있어야 하는 서버 값
  pending?: string;  // 셀러픽 앱 값이 아직 없을 때 보여 줄 말
  ip?: boolean;      // 판매처에 서버 IP 를 등록해야 하는 곳
};
const ESM: Omit<Form, "how"> = {
  fields: [
    { name: "sellerId", label: "판매자 ID" },
    { name: "masterId", label: "ESM 마스터 ID", env: "ESM_MASTER_ID" },
    { name: "secretKey", label: "Secret Key", secret: true, env: "ESM_SECRET_KEY" },
  ],
  ip: true,
};
const esmHow = "ESM 트레이딩 API를 신청해 승인받아야 해요(심사가 있고 거절될 수 있어요). 받은 마스터 ID와 Secret Key, 그리고 이 판매처의 판매자 ID를 넣어 주세요.";

export const FORMS: Record<KeyPlatform, Form> = {
  coupang: {
    how: "쿠팡 Wing → 판매자정보 → 추가판매정보 → 오픈API 키 발급에서 '자체개발(직접입력)'을 고르고, 아래에 적힌 서버 IP를 추가한 뒤 받은 업체코드·Access Key·Secret Key를 넣어 주세요. 키는 180일마다 끝나서 새로 발급해 다시 넣어야 해요.",
    fields: [{ name: "vendorId", label: "업체코드 (A로 시작)" }, { name: "accessKey", label: "Access Key", secret: true }, { name: "secretKey", label: "Secret Key", secret: true }],
    ip: true,
  },
  naver: {
    how: "커머스API센터(apicenter.commerce.naver.com)에서 스마트스토어 계정으로 '직접 사용' 애플리케이션을 만들고, 주문 조회·발주/발송 처리 권한을 켠 뒤 애플리케이션 ID와 시크릿을 넣어 주세요.",
    fields: [{ name: "clientId", label: "애플리케이션 ID" }, { name: "clientSecret", label: "애플리케이션 시크릿", secret: true }],
    // 네이버는 여러 셀러의 내스토어 앱 키를 받아 쓰는 서비스를 막는다(commerce-api 토론 3463). 솔루션마켓·대행사 승인을 받으면 켠다.
    app: ["NAVER_API_APPROVED"],
    pending: "스마트스토어는 키 없이 주문 엑셀로 써요. 스마트스토어센터의 발주(주문)확인/발송관리에서 받은 파일을 주문 화면에 그대로 올려 주세요",
  },
  toss: {
    how: "토스쇼핑 파트너스 → 상점 이름 → 가맹점·계정 관리 → 자체 개발에서 발급한 키를 넣어 주세요.",
    fields: [{ name: "clientId", label: "Client ID" }, { name: "clientSecret", label: "Client Secret", secret: true }],
    ip: true,
  },
  elevenst: {
    how: "11번가 오픈API 센터(openapi.11st.co.kr)에서 발급한 키를 넣어 주세요. 키는 180일마다 끝나서 새로 발급해 다시 넣어야 해요.",
    fields: [{ name: "apiKey", label: "오픈API 키", secret: true }],
    ip: true,
  },
  gmarket: { how: esmHow, ...ESM },
  auction: { how: esmHow, ...ESM },
  kakao: {
    how: "카카오톡 스토어 판매자센터 → 판매자정보 → 판매채널정보관리에서 셀러픽을 연동 대행사로 고르고 받은 REST API 인증키를 넣어 주세요.",
    fields: [{ name: "sellerKey", label: "REST API 인증키", secret: true }],
    app: ["KAKAO_ADMIN_KEY"],
    pending: "카카오는 심사를 통과한 법인에만 연동을 열어 주고, 위탁판매를 돕는 서비스는 심사에서 빼고 있어요. 톡스토어 주문은 주문 엑셀 올리기를 써 주세요",
  },
  cafe24: {
    how: "쇼핑몰 아이디를 넣으면 카페24 화면으로 넘어가 동의만 하면 돼요. 카페24가 모아 온 쿠팡·스마트스토어·G마켓·옥션·11번가 주문은 겹치지 않게 빼고 자사몰 주문만 가져와요.",
    fields: [{ name: "mallId", label: "쇼핑몰 아이디 (주소의 ○○○.cafe24.com)" }],
    app: ["CAFE24_CLIENT_ID", "CAFE24_CLIENT_SECRET"],
    pending: "셀러픽 카페24 앱 등록이 끝난 뒤에 연결할 수 있어요. 그 전에는 주문 엑셀 올리기를 써 주세요",
  },
  playauto: {
    how: "위에 없는 판매처(에이블리·지그재그·오늘의집·SSG·롯데온 등)는 플레이오토 2.0으로 주문을 가져올 수 있어요. 플레이오토 유료 요금제와 API 부가서비스를 따로 결제해야 하고, 판매처 계정은 플레이오토에 등록해요. 플레이오토 환경설정 → API 사용 설정의 솔루션 인증키를 넣고, 플레이오토에서 주문수집·주문확인·송장 전송이 자동으로 돌게 켜 두세요. 셀러픽에 직접 연결한 판매처 주문은 겹치지 않게 빼고 가져와요.",
    fields: [{ name: "authKey", label: "솔루션 인증키", secret: true }, { name: "apiKey", label: "API Key (플레이오토 개발자센터)", secret: true, env: "PLAYAUTO_API_KEY" }],
    ip: true,
  },
};

/** 앱 쪽 값이 다 있는지. 없으면 연결 버튼 대신 준비 중이라고 알려 준다. */
export const appReady = (p: KeyPlatform) => (FORMS[p].app ?? []).every((k) => process.env[k]);

/** 저장된 칸 + 서버 기본값. 하나라도 비면 null. 칸 말고 더 저장된 값(카페24 토큰)도 그대로 넘긴다. */
export function ready(p: KeyPlatform, saved: Record<string, any>) {
  const c = { ...saved };
  for (const f of FORMS[p].fields) c[f.name] ||= f.env ? process.env[f.env] : undefined;
  return appReady(p) && FORMS[p].fields.every((f) => c[f.name]) ? c : null;
}

/** 판매처에서 가져온 주문 한 줄. ref 는 송장 등록·취소 확인 때 다시 쓰는 판매처 쪽 번호들. */
export type MarketOrderLine = {
  parentOrderSn: string; orderSn: string; goodsId: string | null; skuId: string | null;
  goodsName: string; spec: string; quantity: number; orderedAt: Date; shipBy: Date | null;
  recipient: Recipient; ref: Record<string, string | number | boolean>;
  saleKrw?: number | null; feeKrw?: number | null; // 고객이 낸 상품 금액(전체 수량), 판매처 수수료. 모르면 비운다
};
/** 취소·반품·교환 요청. rejected 는 고객이 거둬들였거나 판매처가 철회한 것. */
export type MarketClaim = { orderSn: string; kind: "cancel" | "return" | "exchange"; state: "open" | "done" | "rejected"; note: string };
/** 발송지연 이유(네이버 커머스API 코드). */
export const DELAY_REASONS = { PRODUCT_PREPARE: "상품 준비 중", CUSTOMER_REQUEST: "고객 요청", CUSTOM_BUILD: "주문 제작", RESERVED_DISPATCH: "예약 발송", OVERSEA_DELIVERY: "해외 배송", ETC: "기타" } as const;
export type OpenOrder = { orderSn: string; parentOrderSn: string; ref: Record<string, any> };
/** retry: 앞선 시도가 있었다(판매처에는 이미 들어갔을 수 있다). mates: 같은 송장으로 나가는 같은 묶음의 다른 주문. */
export type Shipment = OpenOrder & { goodsId: string | null; skuId: string | null; quantity: number; carrier: string; trackingNumber: string; retry?: boolean; mates?: OpenOrder["ref"][] };

export class MarketError extends Error {}

/**
 * 판매처 호출. 호출량을 넘겼다는 답(429)은 처리되지 않은 것이라 잠깐 쉬고 다시 보낸다(네이버는 초당 2번까지).
 * 시간당·하루 한도(QUOTA)는 기다려도 안 풀려서 그대로 돌려준다.
 */
export async function marketFetch(url: string, init: RequestInit, ms = 20_000): Promise<Response> {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(ms) })
      .catch((e) => { console.error("판매처 연결 실패", new URL(url).host, e); throw new MarketError(`${new URL(url).host}에 연결하지 못했어요. 다음 실행 때 다시 해요`); });
    if (r.status !== 429 || i === 3 || /QUOTA/.test(await r.clone().text())) return r;
    const wait = Number(r.headers.get("retry-after")) * 1000 || 1100 * (i + 1);
    await new Promise((ok) => setTimeout(ok, Math.min(wait, 10_000)));
  }
}

/** 판매처가 준 이유. 키가 틀렸다는 답(401·403)은 영어로 짧게 올 때가 많아 할 일을 붙인다. */
export const why = (status: number, msg?: unknown) => `${msg ?? status}${status === 401 || status === 403 ? " (판매처에서 연결 키와 허용 IP를 확인해 주세요)" : ""}`;

/** 국제 표기(+82 50-…)로 오는 전화번호를 국내 표기로. 공급처와 도매몰은 국내 번호만 받는다. */
export const krPhone = (p: string) => (/^\+?82[\s-]?0?[1-9]/.test(p.trim()) ? p.trim().replace(/^\+?82[\s-]?0?/, "0") : p);

// 택배사 이름 → 판매처 코드. 쿠팡·네이버는 네이버 커머스API 문서의 코드표(쿠팡은 KDEXP만 문서 예시로 확인).
const COMMON: Record<string, string> = {
  CJ대한통운: "CJGLS", 한진택배: "HANJIN", 롯데택배: "HYUNDAI", 우체국택배: "EPOST", 로젠택배: "KGB", 경동택배: "KDEXP",
  대신택배: "DAESIN", 일양로지스: "ILYANG", 합동택배: "HDEXP", CU편의점택배: "CUPARCEL", "GS Postbox": "CVSNET",
};
export function carrierCode(market: string, name: string, table: Record<string, string> = COMMON) {
  const c = table[name];
  if (!c) throw new MarketError(`${market}에는 "${name}"로 송장을 등록할 수 없어요. 판매처에서 직접 넣어 주세요`);
  return c;
}

const kst = (d: Date) => new Date(d.getTime() + 9 * 36e5).toISOString();
export const kstDay = (d: Date) => kst(d).slice(0, 10);
export const kstIso = (d: Date) => kst(d).replace("Z", "+09:00");
/** 2026-12-22 14:30:00 */
export const kstTime = (d: Date) => kst(d).slice(0, 19).replace("T", " ");
/** 202612221430 (자릿수만큼) */
export const kstDigits = (d: Date, n = 12) => kst(d).replace(/\D/g, "").slice(0, n);
/** 시간대가 안 붙은 판매처 시각(2026-12-22 14:30:00, 20261222143000 …)을 한국 시각으로 읽는다. */
export function kstDate(v: unknown): Date | null {
  let s = String(v ?? "").trim();
  if (!s) return null;
  if (/^\d{8,14}$/.test(s)) s = s.padEnd(14, "0").replace(/(....)(..)(..)(..)(..)(..)/, "$1-$2-$3T$4:$5:$6");
  s = s.replace(/^(\d{4})[/.](\d\d?)[/.](\d\d?)/, "$1-$2-$3").replace(" ", "T").replace(/(?<![\d.])\d(?!\d)/g, "0$&"); // 9:00 → 09:00
  if (s.length === 10) s += "T00:00:00";
  const d = new Date(/(Z|[+-]\d\d:?\d\d)$/.test(s) ? s : `${s}+09:00`);
  return isNaN(+d) ? null : d;
}
