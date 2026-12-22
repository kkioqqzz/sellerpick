import crypto from "node:crypto";
import { decrypt, encrypt } from "./crypto";
import { withSeller } from "./db";
import bcrypt from "bcryptjs";
import { appCreds, confirmShipment, fetchOrderStatuses, fetchRecipient, fetchUnshippedOrders, TEMU_CANCELED, type Recipient, type TemuCreds } from "./temu";
import {
  DELAY_REASONS, FORMS, MarketError, carrierCode, kstDay, kstIso, ready, type KeyPlatform, type MarketOrderLine, type MarketClaim, type OpenOrder, type Platform, type Shipment,
} from "./market-base";
import { auction, cafe24, cafe24Exchange, elevenst, gmarket, kakao, playauto, toss } from "./markets-more";

// 판매처를 같은 모양으로 다룬다: 새 주문 가져오기, 취소 확인, 송장 등록. 여기는 테무·쿠팡·네이버, 나머지는 markets-more.ts.
// 모두 각 판매처의 공식 판매자 API를 쓴다(로그인 화면을 대신 여는 방식 아님).

export { PLATFORMS, type MarketOrderLine, type Platform } from "./market-base";

type CoupangCreds = { vendorId: string; accessKey: string; secretKey: string };
type NaverCreds = { clientId: string; clientSecret: string };
export type MarketCreds = { platform: Exclude<Platform, "file">; creds: any };

// ── 쿠팡 (Wing 오픈API, HMAC 서명) ──

const COUPANG = "https://api-gateway.coupang.com";

export function coupangAuth(c: CoupangCreds, method: string, path: string, query: string, now = new Date()) {
  const d = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z").slice(2); // yyMMddTHHmmssZ (UTC)
  const sig = crypto.createHmac("sha256", c.secretKey).update(d + method + path + query).digest("hex");
  return `CEA algorithm=HmacSHA256, access-key=${c.accessKey}, signed-date=${d}, signature=${sig}`;
}

async function coupangCall<T = any>(c: CoupangCreds, method: string, path: string, opts: { query?: Record<string, string | number | undefined>; body?: unknown } = {}): Promise<T> {
  const query = Object.entries(opts.query ?? {}).filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&");
  const r = await fetch(COUPANG + path + (query ? `?${query}` : ""), {
    method,
    headers: {
      Authorization: coupangAuth(c, method, path, query), Accept: "application/json",
      ...(opts.body !== undefined && { "Content-Type": "application/json;charset=UTF-8" }),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const j = await r.json().catch(() => ({}));
  // 쿠팡은 업무 오류도 HTTP 200 + code "ERROR" 로 줄 때가 있다.
  if (!r.ok || String(j.code).toUpperCase() === "ERROR") throw new MarketError(`쿠팡 오류: ${j.message ?? r.status}`);
  return j as T;
}

/** v5 는 금액을 { units } 로, v4 는 숫자로 준다. */
const money = (v: any): number | null => { const n = Number(v?.units ?? v ?? NaN); return Number.isFinite(n) ? n : null; };

const ordersheets = (c: CoupangCreds, v: "v4" | "v5") => `/v2/providers/openapi/apis/api/${v}/vendors/${c.vendorId}/ordersheets`;

const coupang: Adapter = {
  check: (c: CoupangCreds) => coupangCall(c, "GET", ordersheets(c, "v5"), { query: {
    createdAtFrom: `${kstDay(new Date(Date.now() - 864e5))}+09:00`, createdAtTo: `${kstDay(new Date())}+09:00`, status: "ACCEPT", maxPerPage: 1,
  } }),

  /** 결제완료(ACCEPT)·상품준비중(INSTRUCT) 발주서를 가져오고, 결제완료는 상품준비중으로 넘긴다(그래야 송장을 올릴 수 있음). */
  async fetchNew(c: CoupangCreds, since: Date): Promise<MarketOrderLine[]> {
    const lines: MarketOrderLine[] = [], accept: number[] = [];
    for (const status of ["ACCEPT", "INSTRUCT"]) {
      let nextToken: string | undefined;
      for (let page = 0; page < 40; page++) {
        const r = await coupangCall(c, "GET", ordersheets(c, "v5"), { query: {
          createdAtFrom: `${kstDay(since)}+09:00`, createdAtTo: `${kstDay(new Date())}+09:00`, status, maxPerPage: 50, nextToken,
        } });
        for (const o of r.data ?? []) {
          if (status === "ACCEPT") accept.push(o.shipmentBoxId);
          const rc = o.receiver ?? {};
          for (const it of o.orderItems ?? []) {
            const qty = (it.shippingCount ?? 0) - (it.cancelCount ?? 0);
            if (qty <= 0) continue;
            lines.push({
              parentOrderSn: String(o.orderId), orderSn: `${o.shipmentBoxId}-${it.vendorItemId}`,
              goodsId: String(it.sellerProductId ?? it.vendorItemId), skuId: String(it.vendorItemId),
              goodsName: it.sellerProductName || it.vendorItemName, spec: it.sellerProductItemName || it.vendorItemName || "",
              quantity: qty, saleKrw: money(it.salesPrice) == null ? null : money(it.salesPrice)! * qty, orderedAt: new Date(o.orderedAt ?? o.paidAt ?? Date.now()), shipBy: null,
              recipient: { name: rc.name ?? "", phone: rc.safeNumber ?? "", postCode: rc.postCode ?? "", address: [rc.addr1, rc.addr2].filter(Boolean).join(" "), memo: o.parcelPrintMessage || undefined },
              ref: { shipmentBoxId: o.shipmentBoxId, orderId: o.orderId, vendorItemId: it.vendorItemId },
            });
          }
        }
        nextToken = r.nextToken || undefined;
        if (!nextToken) break;
      }
    }
    for (let i = 0; i < accept.length; i += 50) {
      await coupangCall(c, "PATCH", `${ordersheets(c, "v4")}/acknowledgement`, { body: { vendorId: c.vendorId, shipmentBoxIds: accept.slice(i, i + 50) } });
    }
    return lines;
  },

  /** 묶음배송 단위로 다시 조회해서, 항목의 취소 수량이 주문 수량 이상이면 취소로 본다. */
  async canceled(c: CoupangCreds, open: OpenOrder[]): Promise<Set<string>> {
    const out = new Set<string>();
    const boxes = new Map<number, OpenOrder[]>();
    for (const o of open) boxes.set(o.ref.shipmentBoxId, [...(boxes.get(o.ref.shipmentBoxId) ?? []), o]);
    for (const [box, os] of boxes) {
      const r = await coupangCall(c, "GET", `${ordersheets(c, "v5")}/${box}`);
      const d = Array.isArray(r.data) ? r.data[0] : r.data;
      for (const o of os) {
        const it = (d?.orderItems ?? []).find((x: any) => x.vendorItemId === o.ref.vendorItemId);
        if (it && (it.cancelCount ?? 0) >= (it.shippingCount ?? 0)) out.add(o.orderSn);
      }
    }
    return out;
  },

  async ship(c: CoupangCreds, s: Shipment) {
    const r = await coupangCall(c, "POST", `/v2/providers/openapi/apis/api/v4/vendors/${c.vendorId}/orders/invoices`, { body: {
      vendorId: c.vendorId,
      orderSheetInvoiceApplyDtos: [{
        shipmentBoxId: s.ref.shipmentBoxId, orderId: s.ref.orderId, vendorItemId: s.ref.vendorItemId,
        deliveryCompanyCode: carrierCode("쿠팡", s.carrier), invoiceNumber: s.trackingNumber,
        splitShipping: false, preSplitShipped: false, estimatedShippingDate: "",
      }],
    } });
    const fail = (r.data?.responseList ?? []).find((x: any) => !x.succeed);
    if (fail) throw new MarketError(`쿠팡 송장 등록 실패: ${fail.resultMessage ?? fail.resultCode}`);
  },
};

// ── 네이버 스마트스토어 (커머스API, 셀러가 직접 만든 애플리케이션 = SELF 토큰) ──

const NAVER = "https://api.commerce.naver.com/external";
const naverTokens = new Map<string, { token: string; until: number }>();

export const naverSign = (c: NaverCreds, ts: number) =>
  Buffer.from(bcrypt.hashSync(`${c.clientId}_${ts}`, c.clientSecret)).toString("base64");

async function naverToken(c: NaverCreds) {
  const hit = naverTokens.get(c.clientId);
  if (hit && hit.until > Date.now()) return hit.token;
  const ts = Date.now();
  const r = await fetch(`${NAVER}/v1/oauth2/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.clientId, timestamp: String(ts), grant_type: "client_credentials", client_secret_sign: naverSign(c, ts), type: "SELF" }),
    signal: AbortSignal.timeout(20_000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new MarketError(`스마트스토어 인증 실패: ${j.message ?? r.status}`);
  naverTokens.set(c.clientId, { token: j.access_token, until: Date.now() + (j.expires_in - 1800) * 1000 }); // 30분 남으면 새로
  return j.access_token as string;
}

async function naverCall<T = any>(c: NaverCreds, method: string, path: string, opts: { query?: Record<string, string>; body?: unknown } = {}): Promise<T> {
  const q = opts.query ? `?${new URLSearchParams(opts.query)}` : "";
  const r = await fetch(NAVER + path + q, {
    method,
    headers: { Authorization: `Bearer ${await naverToken(c)}`, ...(opts.body !== undefined && { "Content-Type": "application/json" }) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new MarketError(`스마트스토어 오류: ${j.message ?? r.status}`);
  return j as T;
}

const naverDetails = async (c: NaverCreds, ids: string[]) => {
  const out: any[] = [];
  for (let i = 0; i < ids.length; i += 300) {
    const r = await naverCall(c, "POST", "/v1/pay-order/seller/product-orders/query", { body: { productOrderIds: ids.slice(i, i + 300) } });
    out.push(...(r.data ?? []));
  }
  return out;
};

/** 변경 내역을 24시간씩 끊어 읽는다. 시간순이라 같은 상품주문은 뒤에 온 것이 최신이다. */
async function naverChanges(c: NaverCreds, since: Date) {
  const out: any[] = [];
  for (let from = since.getTime(); from < Date.now(); from += 864e5) {
    let query: Record<string, string> = { lastChangedFrom: kstIso(new Date(from)), lastChangedTo: kstIso(new Date(Math.min(from + 864e5 - 1, Date.now()))) };
    for (let page = 0; page < 40; page++) {
      const r = await naverCall(c, "GET", "/v1/pay-order/seller/product-orders/last-changed-statuses", { query });
      out.push(...(r.data?.lastChangeStatuses ?? []));
      const more = r.data?.more;
      if (!more) break;
      query = { ...query, lastChangedFrom: more.moreFrom, moreSequence: more.moreSequence };
    }
  }
  return out;
}

const NAVER_CLAIMS: Record<string, MarketClaim["kind"]> = { CANCEL: "cancel", ADMIN_CANCEL: "cancel", RETURN: "return", EXCHANGE: "exchange" };

const naver: Adapter = {
  check: (c: NaverCreds) => { naverTokens.delete(c.clientId); return naverToken(c); },

  /** 변경 내역에서 결제완료(PAYED) 상품주문을 모아 상세를 받고, 발주 확인까지 해 둔다. */
  async fetchNew(c: NaverCreds, since: Date): Promise<MarketOrderLine[]> {
    const ids = new Set((await naverChanges(c, since)).filter((x) => x.productOrderStatus === "PAYED").map((x) => x.productOrderId as string));
    const rows = (await naverDetails(c, [...ids])).filter((x) => x.productOrder?.productOrderStatus === "PAYED");
    const unconfirmed = rows.filter((x) => x.productOrder.placeOrderStatus !== "OK").map((x) => x.productOrder.productOrderId);
    for (let i = 0; i < unconfirmed.length; i += 30) {
      await naverCall(c, "POST", "/v1/pay-order/seller/product-orders/confirm", { body: { productOrderIds: unconfirmed.slice(i, i + 30) } });
    }
    return rows.map(({ order, productOrder: p }) => {
      const a = p.shippingAddress ?? {};
      return {
        parentOrderSn: String(order.orderId), orderSn: String(p.productOrderId), goodsId: p.productId ? String(p.productId) : null,
        skuId: p.optionCode ? String(p.optionCode) : null, goodsName: p.productName, spec: p.productOption || "기본",
        quantity: p.remainQuantity ?? p.quantity, saleKrw: p.totalPaymentAmount ?? null,
        feeKrw: p.totalPaymentAmount != null && p.expectedSettlementAmount != null ? Math.max(0, p.totalPaymentAmount - p.expectedSettlementAmount) : null, orderedAt: new Date(order.paymentDate ?? order.orderDate),
        shipBy: p.shippingDueDate ? new Date(p.shippingDueDate) : null,
        recipient: { name: a.name ?? "", phone: a.tel1 ?? "", postCode: a.zipCode ?? "", address: [a.baseAddress, a.detailedAddress].filter(Boolean).join(" "), memo: p.shippingMemo || undefined },
        ref: { productOrderId: String(p.productOrderId) },
      };
    });
  },

  async canceled(c: NaverCreds, open: OpenOrder[]): Promise<Set<string>> {
    const rows = await naverDetails(c, open.map((o) => o.ref.productOrderId));
    return new Set(rows.filter(({ productOrder: p }) => p.productOrderStatus === "CANCELED" || p.claimStatus === "CANCEL_DONE")
      .map(({ productOrder: p }) => String(p.productOrderId)));
  },

  async claims(c: NaverCreds, since: Date): Promise<MarketClaim[]> {
    const last = new Map<string, MarketClaim>();
    for (const x of await naverChanges(c, since)) {
      const kind = NAVER_CLAIMS[x.claimType], st = String(x.claimStatus ?? "");
      if (!kind || !st) continue;
      last.set(String(x.productOrderId), { orderSn: String(x.productOrderId), kind, note: "", state: st.endsWith("_REJECT") ? "rejected" : /(CANCEL|RETURN|EXCHANGE)_DONE$/.test(st) ? "done" : "open" });
    }
    return [...last.values()];
  },

  async delay(c: NaverCreds, o: OpenOrder, due: Date, reason: string) {
    const r = await naverCall(c, "POST", `/v1/pay-order/seller/product-orders/${o.ref.productOrderId}/delay`, { body: {
      dispatchDueDate: kstIso(due), delayedDispatchReason: reason, dispatchDelayedDetailedReason: DELAY_REASONS[reason as keyof typeof DELAY_REASONS],
    } });
    const fail = r.data?.failProductOrderInfos?.[0];
    if (fail) throw new MarketError(`스마트스토어 발송지연 실패: ${fail.message ?? fail.code}`);
  },

  async ship(c: NaverCreds, s: Shipment) {
    const r = await naverCall(c, "POST", "/v1/pay-order/seller/product-orders/dispatch", { body: { dispatchProductOrders: [{
      productOrderId: s.ref.productOrderId, deliveryMethod: "DELIVERY", deliveryCompanyCode: carrierCode("스마트스토어", s.carrier),
      trackingNumber: s.trackingNumber, dispatchDate: kstIso(new Date()),
    }] } });
    const fail = r.data?.failProductOrderInfos?.[0];
    if (fail) throw new MarketError(`스마트스토어 발송 처리 실패: ${fail.message ?? fail.code}`);
  },
};

// ── 테무 (기존 temu.ts 를 같은 모양으로) ──

const temu: Adapter = {
  async fetchNew(c: TemuCreds, since: Date): Promise<MarketOrderLine[]> {
    const lines = await fetchUnshippedOrders(c, since);
    const recipients = new Map<string, Recipient>();
    for (const l of lines) if (!recipients.has(l.parentOrderSn)) recipients.set(l.parentOrderSn, await fetchRecipient(c, l.parentOrderSn));
    return lines.map((l) => ({ ...l, shipBy: null, recipient: recipients.get(l.parentOrderSn)!, ref: {} }));
  },
  async canceled(c: TemuCreds, open: OpenOrder[]): Promise<Set<string>> {
    const st = await fetchOrderStatuses(c, [...new Set(open.map((o) => o.parentOrderSn))]);
    return new Set(open.filter((o) => st.get(o.parentOrderSn) === TEMU_CANCELED).map((o) => o.orderSn));
  },
  async ship(c: TemuCreds, s: Shipment) {
    await confirmShipment(c, { ...s, goodsId: s.goodsId ?? "", skuId: s.skuId ?? "" });
  },
};

type Adapter = {
  fetchNew: (c: any, since: Date) => Promise<MarketOrderLine[]>;
  canceled: (c: any, open: OpenOrder[]) => Promise<Set<string>>;
  ship: (c: any, s: Shipment) => Promise<void>;
  /** 취소·반품·교환 요청. 없는 판매처는 셀러가 주문 화면에서 직접 접수한다. */
  claims?: (c: any, since: Date) => Promise<MarketClaim[]>;
  delay?: (c: any, o: OpenOrder, due: Date, reason: string) => Promise<void>;
  /** 연결 저장 전 확인. 틀리면 판매처 오류를 그대로 던진다. */
  check?: (c: any) => Promise<unknown>;
};
const ADAPTERS: Record<MarketCreds["platform"], Adapter> = {
  temu, coupang, naver, toss, gmarket, auction, elevenst, kakao, cafe24, playauto,
};

/** 판매처별로 같은 이름의 함수를 부른다. */
export const market = {
  fetchNew: (m: MarketCreds, since: Date) => ADAPTERS[m.platform].fetchNew(m.creds, since),
  canceled: (m: MarketCreds, open: OpenOrder[]) => ADAPTERS[m.platform].canceled(m.creds, open),
  ship: (m: MarketCreds, s: Shipment) => ADAPTERS[m.platform].ship(m.creds, s),
  claims: async (m: MarketCreds, since: Date) => (await ADAPTERS[m.platform].claims?.(m.creds, since)) ?? [],
  delay: async (m: MarketCreds, o: OpenOrder, due: Date, reason: string) => ADAPTERS[m.platform].delay?.(m.creds, o, due, reason),
};

/** 저장된 연결 한 줄 → 실제 호출에 쓸 인증 정보. 테스트 모드거나 정보가 모자라면 null. */
export function credsOf(conn: { platform: MarketCreds["platform"]; test_mode: boolean; access_token: string | null; creds: any }): MarketCreds | null {
  if (conn.test_mode) return null;
  const creds = conn.platform === "temu" ? conn.access_token && appCreds(conn.access_token) : conn.creds && ready(conn.platform, conn.creds);
  return creds ? { platform: conn.platform, creds } : null;
}

/** 연결 저장 전 확인: 가벼운 조회나 토큰 발급을 한 번 해 본다. */
export async function checkMarket(platform: KeyPlatform, creds: Record<string, string>) {
  const c = ready(platform, creds);
  if (!c) throw new Error(FORMS[platform].pending ?? "실제로 연결하려면 칸을 모두 채워 주세요");
  await ADAPTERS[platform].check?.(c);
}

/** 살아 있는 카페24 토큰. 2시간짜리라 다 되면 갱신하고, 갱신 토큰도 바뀌므로 줄을 잠그고 바로 저장한다. */
export const cafe24Token = (sellerId: string) => withSeller(sellerId, async (tx) => {
  const [r] = await tx`select creds_enc from store_connections where platform = 'cafe24' for update`;
  const c = JSON.parse(decrypt(r.creds_enc));
  if (c.accessUntil > Date.now() + 6e5) return c.accessToken as string;
  const next = await cafe24Exchange(c.mallId, { refreshToken: c.refreshToken });
  await tx`update store_connections set creds_enc = ${encrypt(JSON.stringify(next))}, updated_at = now() where platform = 'cafe24'`;
  return next.accessToken;
});
