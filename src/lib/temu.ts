import crypto from "node:crypto";

// 테무 파트너 API(openapi router). 한국 셀러는 글로벌 파트너 플랫폼을 쓴다.
// 문서 미러: github.com/opastorello/temu-api-docs (공식 문서는 partner.temu.com, 로그인 필요)
export type TemuCreds = { appKey: string; appSecret: string; accessToken: string; baseUrl?: string };

export class TemuError extends Error {
  constructor(public code: number | string, msg: string) { super(`테무 오류 ${code}: ${msg}`); }
}

/** 서명: 모든 파라미터를 키 이름순으로 key+value 이어 붙이고, 앞뒤에 secret을 붙여 MD5 대문자. 객체 값은 JSON 문자열. */
export function sign(params: Record<string, unknown>, secret: string): string {
  const joined = Object.keys(params).sort()
    .map((k) => k + (typeof params[k] === "object" ? JSON.stringify(params[k]) : String(params[k])))
    .join("");
  return crypto.createHash("md5").update(secret + joined + secret).digest("hex").toUpperCase();
}

export async function temuCall<T = any>(c: TemuCreds, type: string, params: Record<string, unknown>): Promise<T> {
  const body: Record<string, unknown> = {
    ...params, type, app_key: c.appKey, access_token: c.accessToken, data_type: "JSON",
    timestamp: Math.floor(Date.now() / 1000),
  };
  body.sign = sign(body, c.appSecret);
  const res = await fetch(c.baseUrl ?? "https://openapi-b-global.temu.com/openapi/router", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const json = await res.json().catch(() => null);
  if (!json?.success) throw new TemuError(json?.errorCode ?? res.status, json?.errorMsg ?? "응답을 읽지 못했어요");
  return json.result as T;
}

export type TemuListing = {
  externalGoodsId: string; // 우리 상품 id. 같은 상품이 두 번 올라가지 않게 테무 쪽 키로도 쓴다.
  goodsName: string;
  goodsDesc: string;
  bulletPoints: string[];
  images: string[];
  priceKrw: number;
  stock: number;
  shipmentLimitDay: number;
  costTemplate?: string | null;
};

/** 상품 등록 요청 본문(temu.local.goods.v3.add). 카테고리·속성은 v3가 원본 데이터로 자동 매칭한다. */
export function buildV3Add(l: TemuListing, temuImages: string[]) {
  return {
    language: "ko",
    goodsBasic: {
      externalGoodsId: l.externalGoodsId,
      goodsName: l.goodsName.slice(0, 500),
      goodsDesc: l.goodsDesc.slice(0, 2000),
      bulletPoints: l.bulletPoints.slice(0, 5).map((b) => b.slice(0, 200)),
      goodsCarouselImage: temuImages.slice(0, 10),
      shipmentLimitDay: l.shipmentLimitDay,
      ...(l.costTemplate ? { costTemplate: l.costTemplate } : {}),
    },
    skuList: [{
      externalSkuId: `${l.externalGoodsId}-1`,
      price: { basePrice: { amount: String(l.priceKrw), currency: "KRW" } },
      quantity: l.stock,
      images: temuImages.slice(0, 1),
    }],
  };
}

/** 이미지를 테무 저장소로 옮긴 뒤 상품을 등록한다. creds 가 없으면 테스트 모드(실제 호출 없음). */
export async function uploadListing(c: TemuCreds | null, l: TemuListing): Promise<{ goodsId: string; test: boolean }> {
  if (l.images.length < 3) throw new Error("테무는 이미지가 3장 이상 필요해요");
  if (!l.priceKrw) throw new Error("판매가를 입력해 주세요");
  if (!c) return { goodsId: `TEST-${l.externalGoodsId.slice(0, 8)}`, test: true };

  const temuImages: string[] = [];
  for (const fileUrl of l.images.slice(0, 10)) {
    const r = await temuCall<{ url: string }>(c, "bg.local.goods.image.upload", { fileUrl, scalingType: 1 });
    temuImages.push(r.url);
  }
  const r = await temuCall<{ goodsId: number | string }>(c, "temu.local.goods.v3.add", buildV3Add(l, temuImages));
  return { goodsId: String(r.goodsId), test: false };
}

export function appCreds(accessToken: string): TemuCreds | null {
  const { TEMU_APP_KEY: appKey, TEMU_APP_SECRET: appSecret, TEMU_BASE_URL: baseUrl } = process.env;
  return appKey && appSecret ? { appKey, appSecret, accessToken, baseUrl } : null;
}
