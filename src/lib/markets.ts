import crypto from "node:crypto";
import { decrypt, encrypt } from "./crypto";
import { withSeller } from "./db";
import bcrypt from "bcryptjs";
import { appCreds, confirmShipment, fetchCancelRequests, fetchOrderStatuses, fetchRecipient, fetchUnshippedOrders, TEMU_CANCELED, type Recipient, type TemuCreds } from "./temu";
import {
  DELAY_REASONS, FORMS, MarketError, carrierCode, kstDate, kstDay, kstIso, marketFetch, ready, why, type KeyPlatform, type MarketOrderLine, type MarketClaim, type OpenOrder, type Platform, type Shipment,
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
  const r = await marketFetch(COUPANG + path + (query ? `?${query}` : ""), {
    method,
    headers: {
      Authorization: coupangAuth(c, method, path, query), Accept: "application/json",
      ...(opts.body !== undefined && { "Content-Type": "application/json;charset=UTF-8" }),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  // 쿠팡은 업무 오류도 HTTP 200 + code "ERROR" 로 줄 때가 있다.
  if (!r.ok || String(j.code).toUpperCase() === "ERROR") throw new MarketError(`쿠팡 오류: ${why(r.status, j.message)}`);
  return j as T;
}

/** v5 는 금액을 { units } 로, v4 는 숫자로 준다. */
const money = (v: any): number | null => { const n = Number(v?.units ?? v ?? NaN); return Number.isFinite(n) ? n : null; };

const ordersheets = (c: CoupangCreds, v: "v4" | "v5") => `/v2/providers/openapi/apis/api/${v}/vendors/${c.vendorId}/ordersheets`;

const coupang: Adapter = {
  check: (c: CoupangCreds) => coupangCall(c, "GET", ordersheets(c, "v5"), { query: {
    createdAtFrom: `${kstDay(new Date(Date.now() - 864e5))}+09:00`, createdAtTo: `${kstDay(new Date())}+09:00`, status: "ACCEPT", maxPerPage: 1,
  } }),

  /**
   * 결제완료(ACCEPT)를 상품준비중으로 넘긴 뒤(그래야 송장을 올릴 수 있음) 상품준비중 목록에서 읽는다. 결제완료 때는 고객이 주소를 바꿀 수 있고,
   * 환불이 걸린 주문은 넘어가지 않아 저절로 빠진다. 중간에 끊겨도 다음 수집 때 다시 잡힌다.
   */
  async fetchNew(c: CoupangCreds, since: Date, known: Map<string, number>): Promise<MarketOrderLine[]> {
    const list = async (status: string) => {
      const out: any[] = [];
      let nextToken: string | undefined;
      for (let page = 0; page < 40; page++) {
        const r = await coupangCall(c, "GET", ordersheets(c, "v5"), { query: {
          createdAtFrom: `${kstDay(since)}+09:00`, createdAtTo: `${kstDay(new Date())}+09:00`, status, maxPerPage: 50, nextToken,
        } });
        out.push(...(r.data ?? []));
        nextToken = r.nextToken || undefined;
        if (!nextToken) break;
      }
      return out;
    };
    const accept = (await list("ACCEPT")).map((o) => o.shipmentBoxId);
    let failed: unknown;
    for (let i = 0; i < accept.length; i += 50) {
      await coupangCall(c, "PATCH", `${ordersheets(c, "v4")}/acknowledgement`, { body: { vendorId: c.vendorId, shipmentBoxIds: accept.slice(i, i + 50) } })
        .catch((e) => { failed = e; console.error("쿠팡 상품준비중 처리 실패", (e as Error).message); });
    }
    const lines = (await list("INSTRUCT")).flatMap((o) => (o.orderItems ?? []).flatMap((it: any): MarketOrderLine[] => {
      const qty = (it.shippingCount ?? 0) - (it.cancelCount ?? 0), orderSn = `${o.shipmentBoxId}-${it.vendorItemId}`;
      // 환불 대기 수량이 있으면 몇 개를 보낼지 아직 모른다. 정리된 뒤에 받는다.
      if (qty <= 0 || (it.holdCountForCancel > 0 && !known.has(orderSn))) return [];
      const rc = o.receiver ?? {};
      return [{
        parentOrderSn: String(o.orderId), orderSn, goodsId: String(it.sellerProductId ?? it.vendorItemId), skuId: String(it.vendorItemId),
        goodsName: it.sellerProductName || it.vendorItemName, spec: it.sellerProductItemName || it.vendorItemName || "",
        quantity: qty, saleKrw: money(it.salesPrice) == null ? null : money(it.salesPrice)! * qty, orderedAt: kstDate(o.orderedAt ?? o.paidAt) ?? new Date(), shipBy: null,
        recipient: { name: rc.name ?? "", phone: rc.safeNumber || rc.receiverNumber || "", postCode: rc.postCode ?? "", address: [rc.addr1, rc.addr2].filter(Boolean).join(" "), memo: o.parcelPrintMessage || undefined },
        ref: { shipmentBoxId: o.shipmentBoxId, orderId: o.orderId, vendorItemId: it.vendorItemId },
      }];
    }));
    if (failed && !lines.length) throw failed;
    return lines;
  },

  /** 묶음배송 단위로 다시 조회한다. 다 취소된 묶음은 오류(400)로, 일부 취소는 항목의 취소 수량으로 알 수 있다. */
  async canceled(c: CoupangCreds, open: OpenOrder[]): Promise<Set<string>> {
    const out = new Set<string>();
    const boxes = new Map<number, OpenOrder[]>();
    for (const o of open) boxes.set(o.ref.shipmentBoxId, [...(boxes.get(o.ref.shipmentBoxId) ?? []), o]);
    let failed: unknown;
    for (const [box, os] of boxes) {
      const d = await coupangBox(c, box).catch((e) => { failed = e; return undefined; }); // 한 건이 막혀도 나머지는 확인한다
      if (d === undefined) continue;
      for (const o of os) {
        const it = d?.orderItems?.find((x: any) => x.vendorItemId === o.ref.vendorItemId);
        if (d === null || (it && (it.canceled || (it.cancelCount ?? 0) >= (it.shippingCount ?? 1)))) out.add(o.orderSn);
      }
    }
    if (failed && !out.size) throw failed;
    return out;
  },

  /** 출고중지요청(RU)은 아직 안 보낸 주문의 취소, 반품접수(UC)·반품완료(CC)는 보낸 뒤의 반품. */
  async claims(c: CoupangCreds, since: Date): Promise<MarketClaim[]> {
    const last = new Map<string, MarketClaim>();
    for (const status of ["RU", "UC", "CC"]) {
      let nextToken: string | undefined;
      for (let page = 0; page < 40; page++) {
        const r = await coupangCall(c, "GET", `/v2/providers/openapi/apis/api/v6/vendors/${c.vendorId}/returnRequests`, { query: {
          createdAtFrom: kstDay(since), createdAtTo: kstDay(new Date()), status, maxPerPage: 50, nextToken,
        } });
        for (const x of r.data ?? []) for (const it of x.returnItems ?? []) {
          const orderSn = `${it.shipmentBoxId}-${it.vendorItemId}`;
          last.set(orderSn, {
            orderSn, kind: status === "RU" ? "cancel" : "return", state: status === "CC" ? "done" : "open",
            note: it.cancelCount < it.purchaseCount ? `${it.purchaseCount}개 중 ${it.cancelCount}개` : "",
          });
        }
        nextToken = r.nextToken || undefined;
        if (!nextToken) break;
      }
    }
    return [...last.values()];
  },

  /** 한 묶음에 상품이 여럿이면 모두 같은 송장일 때만 한 번에 올리고, 아니면 분리배송으로 나눈다(남은 상품은 출고 예정일을 적어야 함). */
  async ship(c: CoupangCreds, s: Shipment) {
    const d = await coupangBox(c, s.ref.shipmentBoxId);
    if (d === null) throw new MarketError("쿠팡에서 취소되었거나 반품된 주문이라 송장을 등록할 수 없어요");
    const items: any[] = (d?.orderItems ?? []).filter((x: any) => !x.canceled && (x.shippingCount ?? 1) > (x.cancelCount ?? 0));
    const own = (x: any) => x.vendorItemId === s.ref.vendorItemId;
    if (items.length && !items.some(own)) throw new MarketError("쿠팡 묶음에서 이 상품을 찾을 수 없어요. 이미 나눠 보냈을 수 있으니 쿠팡 Wing에서 송장을 확인해 주세요");
    if (d?.invoiceNumber && String(d.invoiceNumber).replace(/\W/g, "") === s.trackingNumber) return; // 앞선 시도나 같은 묶음의 다른 상품이 이미 올렸다
    const same = new Set([s.ref.vendorItemId, ...(s.mates ?? []).map((m) => m.vendorItemId)]);
    const again = !!d?.splitShipping, rest = again ? [] : items.filter((x) => !same.has(x.vendorItemId));
    if (rest.length && d.ableSplitShipping === false) throw new MarketError("쿠팡에서 나눠 보낼 수 없는 묶음 주문이에요. 같은 묶음의 상품을 한 상자로 보내고 같은 송장을 넣어 주세요");
    const dto = (vendorItemId: number, wait = false) => ({
      shipmentBoxId: s.ref.shipmentBoxId, orderId: s.ref.orderId, vendorItemId,
      deliveryCompanyCode: carrierCode("쿠팡", s.carrier), invoiceNumber: wait ? "" : s.trackingNumber,
      splitShipping: again || rest.length > 0, preSplitShipped: again,
      estimatedShippingDate: wait ? kstDay(new Date(Date.now() + 2 * 864e5)) : "", // shortcut: 남은 상품은 이틀 뒤로 적는다(쿠팡은 한 번 적으면 못 바꿈). 공급처별 출고일이 생기면 그 값을 쓴다
    });
    const now = again || !items.length ? [s.ref.vendorItemId] : items.filter((x) => same.has(x.vendorItemId)).map((x) => x.vendorItemId);
    const r = await coupangCall(c, "POST", `/v2/providers/openapi/apis/api/v4/vendors/${c.vendorId}/orders/invoices`, { body: {
      vendorId: c.vendorId, orderSheetInvoiceApplyDtos: [...now.map((v) => dto(v)), ...rest.map((x) => dto(x.vendorItemId, true))],
    } });
    const fail = (r.data?.responseList ?? []).find((x: any) => !x.succeed);
    if (fail) throw new MarketError(`쿠팡 송장 등록 실패: ${fail.resultMessage ?? fail.resultCode}`);
  },
};

/** 묶음배송 하나. 취소·반품된 묶음은 null("해당 주문이 취소 또는 반품되었습니다." 400). */
async function coupangBox(c: CoupangCreds, box: number): Promise<any> {
  try {
    const r = await coupangCall(c, "GET", `${ordersheets(c, "v5")}/${box}`);
    return (Array.isArray(r.data) ? r.data[0] : r.data) ?? {};
  } catch (e) {
    if (/취소 또는 반품/.test((e as Error).message)) return null;
    throw e;
  }
}

// ── 네이버 스마트스토어 (커머스API, 셀러가 직접 만든 애플리케이션 = SELF 토큰) ──

const NAVER = "https://api.commerce.naver.com/external";
const naverTokens = new Map<string, { token: string; until: number }>();

export const naverSign = (c: NaverCreds, ts: number) =>
  Buffer.from(bcrypt.hashSync(`${c.clientId}_${ts}`, c.clientSecret)).toString("base64");

async function naverToken(c: NaverCreds) {
  const hit = naverTokens.get(c.clientId);
  if (hit && hit.until > Date.now()) return hit.token;
  const ts = Date.now();
  const r = await marketFetch(`${NAVER}/v1/oauth2/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.clientId, timestamp: String(ts), grant_type: "client_credentials", client_secret_sign: naverSign(c, ts), type: "SELF" }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new MarketError(`스마트스토어 인증 실패: ${why(r.status, j.message)}`);
  naverTokens.set(c.clientId, { token: j.access_token, until: Date.now() + (j.expires_in - 1800) * 1000 }); // 30분 남으면 새로
  return j.access_token as string;
}

async function naverCall<T = any>(c: NaverCreds, method: string, path: string, opts: { query?: Record<string, string>; body?: unknown } = {}): Promise<T> {
  const q = opts.query ? `?${new URLSearchParams(opts.query)}` : "";
  const r = await marketFetch(NAVER + path + q, {
    method,
    headers: { Authorization: `Bearer ${await naverToken(c)}`, ...(opts.body !== undefined && { "Content-Type": "application/json" }) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new MarketError(`스마트스토어 오류: ${why(r.status, j.message)}`);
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
    // 앞선 시도가 시간 초과였어도 네이버에는 들어갔을 수 있다.
    if (fail && s.retry && (await naverDetails(c, [s.ref.productOrderId]))[0]?.delivery?.trackingNumber === s.trackingNumber) return;
    if (fail) throw new MarketError(`스마트스토어 발송 처리 실패: ${fail.message ?? fail.code}`);
  },
};

// ── 테무 (기존 temu.ts 를 같은 모양으로) ──

const temu: Adapter = {
  async fetchNew(c: TemuCreds, since: Date, known: Map<string, number>): Promise<MarketOrderLine[]> {
    const lines = await fetchUnshippedOrders(c, since);
    const none: Recipient = { name: "", phone: "", postCode: "", address: "" }; // 이미 받은 주문은 주소를 다시 묻지 않고, 못 읽은 주문은 다음 수집 때 다시 본다
    const recipients = new Map<string, Recipient>();
    let failed: unknown;
    for (const l of lines) if (!known.has(l.orderSn) && !recipients.has(l.parentOrderSn)) {
      recipients.set(l.parentOrderSn, await fetchRecipient(c, l.parentOrderSn).catch((e) => { failed = e; return none; }));
    }
    if (failed && [...recipients.values()].every((r) => r === none)) throw failed;
    return lines.map((l) => ({ ...l, shipBy: null, recipient: recipients.get(l.parentOrderSn) ?? none, ref: {} }));
  },
  async claims(c: TemuCreds, _since: Date, open: OpenOrder[]): Promise<MarketClaim[]> {
    const asked = await fetchCancelRequests(c, [...new Set(open.map((o) => o.parentOrderSn))]);
    return open.filter((o) => asked.has(o.orderSn)).map((o) => ({ orderSn: o.orderSn, kind: "cancel", state: "open", note: "" }));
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
  /** known: 이미 받은 주문번호와 수량. */
  fetchNew: (c: any, since: Date, known: Map<string, number>) => Promise<MarketOrderLine[]>;
  canceled: (c: any, open: OpenOrder[]) => Promise<Set<string>>;
  ship: (c: any, s: Shipment) => Promise<void>;
  /** 취소·반품·교환 요청. open 은 아직 공급처가 안 보낸 주문. */
  claims?: (c: any, since: Date, open: OpenOrder[]) => Promise<MarketClaim[]>;
  delay?: (c: any, o: OpenOrder, due: Date, reason: string) => Promise<void>;
  /** 연결 저장 전 확인. 틀리면 판매처 오류를 그대로 던진다. */
  check?: (c: any) => Promise<unknown>;
};
const ADAPTERS: Record<MarketCreds["platform"], Adapter> = {
  temu, coupang, naver, toss, gmarket, auction, elevenst, kakao, cafe24, playauto,
};

/** 판매처별로 같은 이름의 함수를 부른다. */
export const market = {
  fetchNew: (m: MarketCreds, since: Date, known = new Map<string, number>()) => ADAPTERS[m.platform].fetchNew(m.creds, since, known),
  canceled: (m: MarketCreds, open: OpenOrder[]) => ADAPTERS[m.platform].canceled(m.creds, open),
  ship: (m: MarketCreds, s: Shipment) => ADAPTERS[m.platform].ship(m.creds, s),
  claims: async (m: MarketCreds, since: Date, open: OpenOrder[] = []) => (await ADAPTERS[m.platform].claims?.(m.creds, since, open)) ?? [],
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
