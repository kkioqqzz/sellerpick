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

const SLOW_DOWN = 4000004; // 초당 20번을 넘김
export async function temuCall<T = any>(c: TemuCreds, type: string, params: Record<string, unknown>, tries = 3): Promise<T> {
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
  if (json?.errorCode === SLOW_DOWN && tries) {
    await new Promise((ok) => setTimeout(ok, 1100));
    return temuCall(c, type, params, tries - 1);
  }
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

// ── 2단계: 주문 수집과 송장 등록 ──

export type TemuOrderLine = {
  parentOrderSn: string; orderSn: string; goodsId: string; skuId: string;
  goodsName: string; spec: string; quantity: number; orderedAt: Date;
};
export type Recipient = { name: string; phone: string; postCode: string; address: string; memo?: string };

// shortcut: parentOrderStatus 2 = 미발송(Unshipped)로 가정(공개 문서 미러에 코드표 없음). 실제 계정으로 확인 필요.
const UNSHIPPED = 2;

export async function fetchUnshippedOrders(c: TemuCreds, since: Date): Promise<TemuOrderLine[]> {
  const lines: TemuOrderLine[] = [];
  for (let pageNumber = 1; pageNumber <= 50; pageNumber++) {
    const r = await temuCall<{ totalItemNum: number; pageItems: any[] }>(c, "bg.order.list.v2.get", {
      pageNumber, pageSize: 100, parentOrderStatus: UNSHIPPED, createAfter: Math.floor(since.getTime() / 1000),
    });
    for (const item of r.pageItems ?? []) {
      const po = item.parentOrderMap;
      for (const o of item.orderList ?? []) {
        lines.push({
          parentOrderSn: po.parentOrderSn, orderSn: o.orderSn, goodsId: String(o.goodsId), skuId: String(o.skuId),
          goodsName: o.originalGoodsName || o.goodsName, spec: o.originalSpecName || o.spec || "",
          quantity: o.quantity, orderedAt: new Date((o.orderCreateTime ?? po.parentOrderTime) * 1000),
        });
      }
    }
    if (pageNumber * 100 >= (r.totalItemNum ?? 0)) break;
  }
  return lines;
}

export async function fetchRecipient(c: TemuCreds, parentOrderSn: string): Promise<Recipient> {
  const r = await temuCall<any>(c, "bg.order.shippinginfo.v2.get", { parentOrderSn });
  return {
    name: r.receiptName ?? "", phone: r.mobile ?? "", postCode: r.postCode ?? "",
    address: r.addressLineAll || [r.regionName1, r.regionName2, r.regionName3, r.addressLine1, r.addressLine2].filter(Boolean).join(" "),
  };
}

let carrierCache: { id: number; name: string }[] | null = null;

export async function carrierId(c: TemuCreds, carrierName: string): Promise<number> {
  carrierCache ??= (await temuCall<any[]>(c, "bg.logistics.companies.get", {}))
    .map((x) => ({ id: x.logisticsServiceProviderId, name: `${x.logisticsServiceProviderName} ${x.logisticsBrandName ?? ""}` }));
  const key = carrierName.replace(/\s/g, "");
  const hit = carrierCache.find((x) => x.name.replace(/\s/g, "").includes(key) || key.includes(x.name.split(" ")[0]));
  if (!hit) throw new Error(`테무에서 택배사 "${carrierName}"를 찾지 못했어요`);
  return hit.id;
}

/** 송장 한 건을 테무 주문에 등록(자체 배송). */
export async function confirmShipment(c: TemuCreds, o: {
  parentOrderSn: string; orderSn: string; goodsId: string; skuId: string; quantity: number; carrier: string; trackingNumber: string; retry?: boolean;
}) {
  await temuCall(c, "bg.logistics.shipment.v2.confirm", {
    sendType: 0,
    sendRequestList: [{
      carrierId: await carrierId(c, o.carrier),
      trackingNumber: o.trackingNumber,
      orderSendInfoList: [{
        parentOrderSn: o.parentOrderSn, orderSn: o.orderSn, goodsId: Number(o.goodsId), skuId: Number(o.skuId), quantity: o.quantity,
      }],
    }],
  }).catch((e) => { if (!(o.retry && e.code === 120012004)) throw e; }); // 앞선 시도가 이미 들어갔다(The order has been shipped)
}

// shortcut: parentOrderStatus 3 = 취소(Canceled)로 가정. 실제 계정으로 확인 필요.
export const TEMU_CANCELED = 3;

/** 아직 안 끝난 취소 신청이 있는 주문번호. 상태 묶음 1 = 처리 대기(문서 41 Return and refund guide). */
export async function fetchCancelRequests(c: TemuCreds, parentOrderSns: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < parentOrderSns.length; i += 50) {
    const r = await temuCall<{ data?: any[] }>(c, "bg.aftersales.cancel.list.get", { pageNo: 1, pageSize: 100, afterSalesStatusGroup: 1, parentOrderSnList: parentOrderSns.slice(i, i + 50) });
    for (const d of r?.data ?? []) for (const a of d.afterSalesInfoList ?? []) out.add(a.orderSn);
  }
  return out;
}

/** 부모 주문번호별 현재 상태. */
export async function fetchOrderStatuses(c: TemuCreds, parentOrderSns: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let i = 0; i < parentOrderSns.length; i += 50) {
    const batch = parentOrderSns.slice(i, i + 50);
    const r = await temuCall<{ pageItems: any[] }>(c, "bg.order.list.v2.get", { pageNumber: 1, pageSize: 100, parentOrderSnList: batch });
    for (const item of r.pageItems ?? []) out.set(item.parentOrderMap.parentOrderSn, item.parentOrderMap.parentOrderStatus);
  }
  return out;
}
