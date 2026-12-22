import crypto from "node:crypto";
import { MarketError, carrierCode, kstDate, kstDay, kstDigits, kstIso, kstTime, marketFetch, why, type MarketClaim, type MarketOrderLine, type OpenOrder, type Platform, type Shipment } from "./market-base";
import { normalizeCarrier } from "./order-sheet";

// 토스쇼핑·G마켓·옥션·11번가·카카오톡 스토어·카페24·플레이오토. 모양은 markets.ts 와 같다.
// 실제 판매자 키로는 아직 확인 전이다. 11번가는 공식 주문 문서가 로그인 뒤에만 열려 공개된 연동 코드들로 맞춰 봤다.

const chunk = <T>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const join = (...a: unknown[]) => a.filter(Boolean).join(" ").trim();

async function json(url: string, init: RequestInit) {
  const r = await marketFetch(url, init);
  return { r, j: (await r.json().catch(() => ({}))) as any };
}

// ── 토스쇼핑 (shopping-fep, client_credentials 토큰) ──

type TossCreds = { clientId: string; clientSecret: string };
const TOSS = "https://shopping-fep.toss.im/api/v3/shopping-fep";
const tossTokens = new Map<string, { token: string; until: number }>(); // shortcut: 서버마다 따로 기억. 서버를 여러 대로 늘리면 DB 에 둔다

async function tossToken(c: TossCreds) {
  const hit = tossTokens.get(c.clientId);
  if (hit && hit.until > Date.now()) return hit.token;
  const { r, j } = await json("https://oauth2.cert.toss.im/token", {
    method: "POST",
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: c.clientId, client_secret: c.clientSecret, scope: "toss-shopping-fep:write" }),
  });
  if (!r.ok || !j.access_token) throw new MarketError(`토스쇼핑 인증 실패: ${why(r.status, j.error_description ?? j.error)}`);
  tossTokens.set(c.clientId, { token: j.access_token, until: Date.now() + (j.expires_in ?? 3600) * 900 });
  return j.access_token as string;
}

async function tossCall(c: TossCreds, method: string, path: string, body?: unknown, tries = 3): Promise<any> {
  const { r, j } = await json(TOSS + path, {
    method, headers: { Authorization: `Bearer ${await tossToken(c)}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (r.status === 401) tossTokens.delete(c.clientId);
  if (j.error?.errorCode === "TOO_MANY_REQUEST" && tries) { // 토스는 호출량 초과도 200 으로 답한다
    await new Promise((ok) => setTimeout(ok, 1100));
    return tossCall(c, method, path, body, tries - 1);
  }
  if (!r.ok || j.resultType === "FAIL") throw new MarketError(`토스쇼핑 오류: ${j.error?.reason ?? r.status}`);
  return j.success;
}

const TOSS_CARRIERS: Record<string, string> = {
  ...Object.fromEntries(["CJ대한통운", "한진택배", "롯데택배", "우체국택배", "로젠택배", "경동택배", "대신택배", "일양로지스", "합동택배", "CU편의점택배"].map((n) => [n, n])),
  "GS Postbox": "GS25편의점택배",
};

export const toss = {
  check: (c: TossCreds) => { tossTokens.delete(c.clientId); return tossToken(c); },

  /** 결제완료·상품준비중을 가져오고, 결제완료는 상품준비중으로 넘긴다(그래야 송장을 올릴 수 있음). */
  async fetchNew(c: TossCreds, since: Date): Promise<MarketOrderLine[]> {
    const rows: any[] = [];
    for (const status of ["PAID", "PREPARING_PRODUCT"]) {
      let nextCursor = "";
      for (let page = 0; page < 40; page++) {
        const q = new URLSearchParams({ status, startDate: kstDay(since), endDate: kstDay(new Date()), limit: "50", ...(nextCursor && { nextCursor }) });
        const s = await tossCall(c, "GET", `/orders/v2?${q}`);
        rows.push(...(s?.results ?? []).map((x: any) => ({ ...x, paid: status === "PAID" })));
        nextCursor = s?.nextCursor ? String(s.nextCursor) : "";
        if (!nextCursor) break;
      }
    }
    for (const ids of chunk(rows.filter((x) => x.paid).map((x) => x.orderProductId), 100)) {
      await tossCall(c, "PUT", "/orders/products/status", { orderProductIds: ids, status: "PREPARING_PRODUCT" });
    }
    return rows.map((x): MarketOrderLine => ({
      parentOrderSn: String(x.orderId), orderSn: String(x.orderProductId), goodsId: String(x.productId), skuId: x.productItemId ? String(x.productItemId) : null,
      goodsName: x.productName, spec: x.optionName || "기본", quantity: x.quantity, saleKrw: x.price ?? null, orderedAt: kstDate(x.orderedAt) ?? new Date(),
      shipBy: dayEnd(x.shippingDeadlineAt),
      recipient: { name: x.receiverName ?? "", phone: x.receiverPhone || x.receiverRealPhone || "", postCode: x.zipCode ?? "", address: join(x.address, x.detailAddress), memo: x.shippingNote || undefined },
      ref: { orderProductId: x.orderProductId },
    }));
  },

  async canceled(c: TossCreds, open: OpenOrder[]) {
    const out = new Set<string>();
    for (const o of open) {
      const x = await tossCall(c, "GET", `/orders/products/${o.ref.orderProductId}`);
      if (x?.orderProductStatus === "CANCELED_PAYMENT") out.add(o.orderSn);
    }
    return out;
  },

  /** 상태를 안 적으면 모든 상태의 주문이 온다. */
  async claims(c: TossCreds, since: Date): Promise<MarketClaim[]> {
    const out: MarketClaim[] = [];
    let nextCursor = "";
    for (let page = 0; page < 40; page++) {
      const s = await tossCall(c, "GET", `/orders/v2?${new URLSearchParams({ startDate: kstDay(since), endDate: kstDay(new Date()), limit: "50", ...(nextCursor && { nextCursor }) })}`);
      for (const x of s?.results ?? []) {
        const st = String(x.orderProductStatus), kind = /CANCEL/.test(st) ? "cancel" : /EXCHANGE|CLAIM_DELIVERING/.test(st) ? "exchange" : "return";
        if (st === "CANCELED_PAYMENT" || !/CLAIM|RETURN|EXCHANGE/.test(st)) continue;
        out.push({ orderSn: String(x.orderProductId), kind, note: "", state: /REJECTED/.test(st) ? "rejected" : /COMPLETED/.test(st) ? "done" : "open" });
      }
      nextCursor = s?.nextCursor ? String(s.nextCursor) : "";
      if (!nextCursor) break;
    }
    return out;
  },

  async ship(c: TossCreds, s: Shipment) {
    await tossCall(c, "PUT", "/orders/products/delivery", {
      orderProductId: s.ref.orderProductId, deliveryCompany: carrierCode("토스쇼핑", s.carrier, TOSS_CARRIERS), trackingNumber: s.trackingNumber,
    });
  },
};

/** 날짜만 온 발송 기한은 그날 끝까지로 본다. */
function dayEnd(v: unknown) {
  const d = kstDate(v);
  return d && /^\d{4}-?\d\d-?\d\d$/.test(String(v)) ? new Date(+d + 864e5 - 1000) : d;
}

// ── G마켓·옥션 (ESM 트레이딩 API, JWT) ──

type EsmCreds = { sellerId: string; masterId: string; secretKey: string };
const ESM = "https://sa2.esmplus.com";
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");

export function esmJwt(c: EsmCreds, site: "A" | "G", host = new URL(process.env.APP_URL ?? "https://app.sellerpick.kr").hostname) {
  const body = `${b64({ alg: "HS256", typ: "JWT", kid: c.masterId })}.${b64({ iss: host, sub: "sell", aud: "sa.esmplus.com", ssi: `${site}:${c.sellerId}` })}`;
  return `${body}.${crypto.createHmac("sha256", c.secretKey).update(body).digest("base64url")}`;
}

// 호출 간격 지키기(ESM 주문조회 5초에 한 번, 플레이오토 1초에 세 번). shortcut: 이 서버 안에서만 지킨다. 서버를 늘리면 DB 잠금으로 바꾼다.
const nextTurn = new Map<string, number>();
async function turn(id: string, gapMs: number) {
  const at = Math.max(Date.now(), nextTurn.get(id) ?? 0);
  nextTurn.set(id, at + gapMs);
  if (at > Date.now()) await new Promise((ok) => setTimeout(ok, at - Date.now()));
}

const ESM_CARRIERS: Record<string, string> = {
  CJ대한통운: "10013", 한진택배: "10007", 롯데택배: "10008", 우체국택배: "10005", 로젠택배: "10003", 경동택배: "10016",
  대신택배: "10014", 일양로지스: "10015", 합동택배: "10074", CU편의점택배: "10236", "GS Postbox": "10073",
};

function esm(name: string, site: "A" | "G") {
  const call = async (c: EsmCreds, path: string, body?: unknown) => {
    const { r, j } = await json(ESM + path, {
      method: "POST", headers: { Authorization: `Bearer ${esmJwt(c, site)}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!r.ok || (j.ResultCode ?? 0) !== 0) throw new MarketError(`${name} 오류: ${why(r.status, j.Message ?? j.status?.message)}`);
    return j.Data;
  };
  const orders = async (c: EsmCreds, orderStatus: number, since: Date) => {
    const out: any[] = [];
    for (let pageIndex = 1; pageIndex <= 20; pageIndex++) {
      await turn(c.masterId, 5100);
      const d = await call(c, "/shipping/v1/Order/RequestOrders", {
        siteType: site === "A" ? 1 : 2, orderStatus, requestDateType: 2, requestDateFrom: kstDay(since),
        requestDateTo: kstDay(new Date(Date.now() + 864e5)), pageIndex, pageSize: 500, // 오늘 주문까지 받으려면 내일 날짜를 넣어야 한다
      });
      const rows = d?.RequestOrders ?? [];
      out.push(...rows);
      if (rows.length < 500) break;
    }
    return out;
  };
  const optionText = (l: any[] | null | undefined) => (l ?? []).filter((x) => x.ItemOptionValue)
    .map((x) => x.ItemOptionValue + (l!.length > 1 && x.ItemOptionOrderCnt > 1 ? ` × ${x.ItemOptionOrderCnt}` : "")).join(", ");

  const status = async (c: EsmCreds, o: OpenOrder) =>
    [await call(c, "/shipping/v1/Delivery/GetDeliveryStatus", { OrderNo: o.ref.orderNo })].flat().find((x) => String(x?.OrderNo) === o.orderSn);

  return {
    check: (c: EsmCreds) => orders(c, 1, new Date()),

    /** 결제완료를 주문확인으로 넘긴 뒤 배송준비중 목록에서 읽는다(주문확인 때 주소가 바뀔 수 있고, 중간에 끊겨도 다음에 다시 잡힘). */
    async fetchNew(c: EsmCreds, since: Date): Promise<MarketOrderLine[]> {
      for (const o of await orders(c, 1, since)) {
        if (o.IsGiftOrder && o.GiftOrderStatus === 1) continue; // 선물 받는 분이 아직 주소를 안 넣음
        await call(c, `/shipping/v1/Order/OrderCheck/${o.OrderNo}`).catch((e) => console.error(`${name} 주문확인 실패`, o.OrderNo, (e as Error).message));
      }
      return (await orders(c, 2, since))
        // 안심번호는 결제 뒤 몇 분 늦게 나온다. 10분까지는 다음 수집으로 미룬다.
        .filter((o) => o.HpNo || o.TelNo || Date.now() - +(kstDate(o.PayDate) ?? 0) > 6e5)
        .map((o) => {
          const extra = optionText(o.ItemOptionAdditionList);
          return {
            parentOrderSn: String(o.PayNo), orderSn: String(o.OrderNo), goodsId: String(o.SiteGoodsNo), skuId: null, goodsName: o.GoodsName,
            spec: (optionText(o.ItemOptionSelectList) || "기본") + (extra && ` / 추가: ${extra}`), quantity: o.ContrAmount,
            orderedAt: kstDate(o.PayDate ?? o.OrderDate) ?? new Date(), shipBy: dayEnd(o.TransDueDate),
            recipient: { name: o.ReceiverName ?? "", phone: o.HpNo || o.TelNo || "", postCode: o.ZipCode ?? "", address: o.DelFullAddress || join(o.DelFrontAddress, o.DelBackAddress), memo: o.DelMemo || undefined },
            ref: { orderNo: o.OrderNo },
          };
        });
    },

    async canceled(c: EsmCreds, open: OpenOrder[]) {
      const out = new Set<string>();
      for (const o of open) {
        const x = await status(c, o);
        if (x?.Status === 6 || x?.ClaimStatus === 3) out.add(o.orderSn);
      }
      return out;
    },

    /** 아직 안 보낸 주문에 진행 중인 클레임이 있으면 발주를 멈춘다. */
    async claims(c: EsmCreds, _since: Date, open: OpenOrder[]): Promise<MarketClaim[]> {
      const out: MarketClaim[] = [];
      for (const o of open) if ([1, 2].includes((await status(c, o))?.ClaimStatus)) out.push({ orderSn: o.orderSn, kind: "cancel", state: "open", note: "" });
      return out;
    },

    async ship(c: EsmCreds, s: Shipment) {
      await call(c, "/shipping/v1/Delivery/ShippingInfo", {
        OrderNo: s.ref.orderNo, ShippingDate: kstIso(new Date()).slice(0, 19), DeliveryCompanyCode: Number(carrierCode(name, s.carrier, ESM_CARRIERS)), InvoiceNo: s.trackingNumber,
      });
    },
  };
}
export const gmarket = esm("G마켓", "G"), auction = esm("옥션", "A");

// ── 11번가 (오픈API, XML euc-kr) ──

type ElevenCreds = { apiKey: string };

const xmlText = (s: string) => s.replace(/^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, "&").trim();
/** <ns2:order> 묶음들을 { 칸: 값 } 으로. 11번가 응답은 두 단계뿐이라 정규식으로 충분하다. */
export const xmlOrders = (xml: string) => [...xml.matchAll(/<(?:\w+:)?order>([\s\S]*?)<\/(?:\w+:)?order>/g)].map((m) =>
  Object.fromEntries([...m[1].matchAll(/<(\w+)>([\s\S]*?)<\/\1>/g)].map((f) => [f[1], xmlText(f[2])])) as Record<string, string>);

async function eleven(c: ElevenCreds, path: string) {
  const r = await marketFetch(`https://api.11st.co.kr/rest${path}`, { headers: { openapikey: c.apiKey } });
  const buf = Buffer.from(await r.arrayBuffer());
  const xml = new TextDecoder(/encoding=["']utf-8/i.test(buf.subarray(0, 100).toString("latin1")) ? "utf-8" : "euc-kr").decode(buf);
  const code = Number(xml.match(/<(?:\w+:)?result_code>\s*(-?\d+)/)?.[1] ?? 0);
  const text = xmlText(xml.match(/<(?:\w+:)?result_text>([\s\S]*?)<\//)?.[1] ?? "");
  if (!r.ok || (code < 0 && !/(조회|결과|주문|데이터).*없/.test(text))) throw new MarketError(`11번가 오류: ${why(r.status, text || undefined)}`);
  return xmlOrders(xml);
}
const ELEVEN_CARRIERS: Record<string, string> = { CJ대한통운: "00034", 한진택배: "00011", 롯데택배: "00012", 우체국택배: "00007", 로젠택배: "00002" };
const elevenSn = (o: Record<string, string>) => `${o.ordNo}-${o.ordPrdSeq}`;

export const elevenst = {
  check: (c: ElevenCreds) => eleven(c, `/ordservices/complete/${kstDigits(new Date(Date.now() - 36e5))}/${kstDigits(new Date())}`),

  /** 결제완료를 발주확인으로 넘기고, 발송 대상 목록과 합쳐 돌려준다. */
  async fetchNew(c: ElevenCreds, since: Date): Promise<MarketOrderLine[]> {
    const range = `${kstDigits(since)}/${kstDigits(new Date())}`;
    const fresh = await eleven(c, `/ordservices/complete/${range}`);
    for (const o of fresh) {
      await eleven(c, `/ordservices/reqpackaging/${o.ordNo}/${o.ordPrdSeq}/${o.addPrdYn || "N"}/${o.addPrdNo || "null"}/${o.dlvNo}`)
        .catch((e) => console.error("11번가 발주확인 실패", o.ordNo, (e as Error).message));
    }
    const rows = [...new Map([...fresh, ...(await eleven(c, `/ordservices/packaging/${range}`))].map((o) => [elevenSn(o), o])).values()];
    return rows.map((o) => ({
      parentOrderSn: o.ordNo, orderSn: elevenSn(o), goodsId: o.prdNo ?? null, skuId: null, goodsName: o.prdNm, spec: o.slctPrdOptNm || "기본",
      quantity: Number(o.ordQty) || 1, orderedAt: kstDate(o.ordStlEndDt || o.ordDt) ?? new Date(), shipBy: null,
      recipient: { name: o.rcvrNm ?? "", phone: o.rcvrPrtblNo || o.rcvrTlphn || "", postCode: o.rcvrMailNo ?? "", address: join(o.rcvrBaseAddr, o.rcvrDtlsAddr), memo: o.ordDlvReqCont || undefined },
      // 한 배송번호에 상품이 여럿이면 공급처마다 송장이 달라 나눠 보내야 한다.
      ref: { ordNo: o.ordNo, ordPrdSeq: o.ordPrdSeq, dlvNo: o.dlvNo, split: rows.filter((x) => x.dlvNo === o.dlvNo).length > 1 },
    }));
  },

  async canceled(c: ElevenCreds, open: OpenOrder[]) {
    const gone = await eleven(c, `/claimservice/canceledorders/${kstDigits(new Date(Date.now() - 6 * 864e5))}/${kstDigits(new Date())}`);
    const sns = new Set(gone.map(elevenSn));
    return new Set(open.map((o) => o.orderSn).filter((sn) => sns.has(sn)));
  },

  async ship(c: ElevenCreds, s: Shipment) {
    const { ordNo, ordPrdSeq, dlvNo, split } = s.ref;
    await eleven(c, `/ordservices/reqdelivery/${kstDigits(new Date())}/01/${carrierCode("11번가", s.carrier, ELEVEN_CARRIERS)}/${s.trackingNumber}/${dlvNo}${split ? `/Y/${ordNo}/${ordPrdSeq}` : ""}`);
  },
};

// ── 카카오톡 스토어 (연동 대행사 Admin 키 + 셀러 인증키) ──

type KakaoCreds = { sellerKey: string };
async function kakaoCall(c: KakaoCreds, method: string, path: string, body?: unknown) {
  const { r, j } = await json(`https://kapi.kakao.com${path}`, {
    method,
    headers: {
      Authorization: `KakaoAK ${process.env.KAKAO_ADMIN_KEY}`, "Target-Authorization": `KakaoAK ${c.sellerKey}`, "channel-ids": "101",
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) throw new MarketError(`카카오톡 스토어 오류: ${why(r.status, j.extras?.error_message ?? j.msg ?? j.message)}`);
  return j;
}
const kakaoDetails = async (c: KakaoCreds, ids: (string | number)[]) =>
  (await Promise.all(chunk(ids, 300).map((x) => kakaoCall(c, "GET", `/v1/shopping/orders/bulk?order_ids=${x.join(",")}`)))).flatMap((r) => r.content ?? []);
const KAKAO_CARRIERS: Record<string, string> = {
  CJ대한통운: "CJGLS", 한진택배: "HANJIN", 롯데택배: "LOTTE", 우체국택배: "EPOST", 로젠택배: "KGB", 경동택배: "KDEXP",
  대신택배: "DAESIN", 일양로지스: "ILYANG", 합동택배: "HDEXP", "GS Postbox": "CVSNET",
};

export const kakao = {
  check: (c: KakaoCreds) => kakaoCall(c, "POST", "/v1/store/register"),

  /** 배송요청·배송준비중을 하루씩 끊어 모으고, 배송요청은 주문확인으로 넘긴다. */
  async fetchNew(c: KakaoCreds, since: Date): Promise<MarketOrderLine[]> {
    const ids = { ShippingRequest: new Set<string>(), ShippingWaiting: new Set<string>() };
    for (let from = +since; from < Date.now(); from += 864e5) {
      for (const orderStatus of ["ShippingRequest", "ShippingWaiting"] as const) {
        let token = "";
        for (let page = 0; page < 40; page++) {
          const r = await kakaoCall(c, "GET", `/v2/shopping/orders/paidAt?${new URLSearchParams({
            orderStatus, size: "100", from: kstTime(new Date(from)), to: kstTime(new Date(Math.min(from + 864e5 - 1000, Date.now()))), ...(token && { token }),
          })}`);
          for (const x of r.contents ?? []) ids[orderStatus].add(String(x.orderId));
          token = r.contents?.length ? r.token ?? "" : "";
          if (!token) break;
        }
      }
    }
    for (const orderIds of chunk([...ids.ShippingRequest].map(Number), 200)) {
      await kakaoCall(c, "POST", "/v1/shopping/orders/deliveries/status/confirm", { orderIds }) // 일부만 실패해도 오류로 온다
        .catch((e) => console.error("카카오 주문확인 일부 실패", (e as Error).message));
    }
    return (await kakaoDetails(c, [...new Set([...ids.ShippingRequest, ...ids.ShippingWaiting])]))
      .filter((o) => /^Shipping(Request|Waiting)$/.test(o.orderBase?.status))
      .map((o) => {
        const p = o.orderProduct ?? {}, d = o.orderDeliveryRequest ?? {};
        return {
          parentOrderSn: String(o.orderBase.paymentId ?? o.id), orderSn: String(o.id), goodsId: String(p.id), skuId: p.sellerItemNo || null,
          goodsName: p.name, spec: p.optionContent || "기본", quantity: p.quantity, orderedAt: kstDate(o.orderBase.paidAt) ?? new Date(), shipBy: null,
          recipient: {
            name: d.receiverName ?? "", phone: d.receiverMobileNumber || d.receiverPhoneNumber || "", postCode: d.roadZipCode || d.zipcode || "",
            address: d.receiverAddress || join(d.receiverAddress1, d.receiverAddress2), memo: d.requirement || undefined,
          },
          ref: { orderId: String(o.id) },
        };
      });
  },

  async canceled(c: KakaoCreds, open: OpenOrder[]) {
    const rows = await kakaoDetails(c, open.map((o) => o.ref.orderId));
    return new Set(rows.filter((o) => /(Cancel|Refund)Complete$/.test(o.orderBase?.status)).map((o) => String(o.id)));
  },

  /** 아직 안 보낸 주문의 상태가 배송이 아니라 취소·환불·반품·교환 쪽이면 발주를 멈춘다. */
  async claims(c: KakaoCreds, _since: Date, open: OpenOrder[]): Promise<MarketClaim[]> {
    return (await kakaoDetails(c, open.map((o) => o.ref.orderId)))
      .filter((o) => /Cancel|Refund|Return|Exchange/.test(o.orderBase?.status) && !/Complete$/.test(o.orderBase.status))
      .map((o) => ({ orderSn: String(o.id), kind: "cancel", state: "open", note: "" }));
  },

  async ship(c: KakaoCreds, s: Shipment) {
    await kakaoCall(c, "POST", "/v1/shopping/orders/deliveries/invoices", [{
      orderId: Number(s.ref.orderId), shippingMethod: "SHIPPING",
      deliveryInvoiceInfo: { deliveryCompanyCode: carrierCode("카카오톡 스토어", s.carrier, KAKAO_CARRIERS), invoiceNumber: s.trackingNumber },
    }]);
  },
};

// ── 카페24 (OAuth 앱) ──

/** token 은 부를 때마다 살아 있는 액세스 토큰을 준다(orders.ts 가 DB 에서 갱신해 저장). */
type Cafe24Creds = { mallId: string; token: () => Promise<string> };
export type Cafe24Tokens = { mallId: string; accessToken: string; accessUntil: number; refreshToken: string };
export const CAFE24_SCOPES = "mall.read_order,mall.write_order,mall.read_shipping";
export const isMallId = (v: string) => /^[a-z0-9][a-z0-9_-]{1,40}$/.test(v); // 주소에 그대로 들어가므로 꼭 확인
const cafe24Url = (mallId: string) => {
  if (!isMallId(mallId)) throw new MarketError("카페24 쇼핑몰 아이디를 확인해 주세요 (영문 소문자·숫자)");
  return `https://${mallId}.cafe24api.com/api/v2`;
};
const cafe24Redirect = () => `${process.env.APP_URL ?? "http://localhost:3000"}/api/cafe24/callback`;

export const cafe24Authorize = (mallId: string, state: string) => `${cafe24Url(mallId)}/oauth/authorize?${new URLSearchParams({
  response_type: "code", client_id: process.env.CAFE24_CLIENT_ID!, state, redirect_uri: cafe24Redirect(), scope: CAFE24_SCOPES })}`;

/** 동의 코드나 갱신 토큰을 새 토큰으로 바꾼다. 갱신 토큰은 한 번 쓰면 버려지므로 받은 즉시 저장해야 한다. */
export async function cafe24Exchange(mallId: string, grant: { code: string } | { refreshToken: string }): Promise<Cafe24Tokens> {
  const { r, j } = await json(`${cafe24Url(mallId)}/oauth/token`, {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${process.env.CAFE24_CLIENT_ID}:${process.env.CAFE24_CLIENT_SECRET}`).toString("base64")}` },
    body: new URLSearchParams("code" in grant
      ? { grant_type: "authorization_code", code: grant.code, redirect_uri: cafe24Redirect() }
      : { grant_type: "refresh_token", refresh_token: grant.refreshToken }),
  });
  if (!r.ok || !j.access_token) throw new MarketError(`카페24 연결이 끊겼어요. 설정에서 다시 연결해 주세요 (${j.error_description ?? j.error ?? r.status})`);
  return { mallId, accessToken: j.access_token, refreshToken: j.refresh_token, accessUntil: +(kstDate(j.expires_at) ?? Date.now() + 72e5) };
}

async function cafe24Call(c: Cafe24Creds, method: string, path: string, body?: unknown) {
  const { r, j } = await json(`${cafe24Url(c.mallId)}/admin${path}`, {
    method, headers: { Authorization: `Bearer ${await c.token()}`, "Content-Type": "application/json", "X-Cafe24-Api-Version": "2026-12-01" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) throw new MarketError(`카페24 오류: ${j.error?.message ?? r.status}`);
  return j;
}
// 카페24가 다른 마켓에서 모아 온 주문. 셀러픽이 그 마켓에서 직접 가져오므로 뺀다(두 번 발주 방지).
const OTHER_PLACES = new Set(["coupang", "shopn", "gmarket", "auction", "sk11st", "inpark"]);

export const cafe24 = {
  async fetchNew(c: Cafe24Creds, since: Date): Promise<MarketOrderLine[]> {
    const orders: any[] = [];
    for (let offset = 0; offset <= 8000; offset += 500) {
      const { orders: rows = [] } = await cafe24Call(c, "GET", `/orders?${new URLSearchParams({
        start_date: kstDay(since), end_date: kstDay(new Date()), date_type: "pay_date", order_status: "N10,N20", embed: "items,receivers", limit: "500", offset: String(offset),
      })}`);
      orders.push(...rows.filter((o: any) => !OTHER_PLACES.has(o.order_place_id)));
      if (rows.length < 500) break;
    }
    const prepare = orders.map((o) => ({
      order_id: o.order_id, process_status: "prepare", order_item_code: (o.items ?? []).filter((i: any) => i.order_status === "N10").map((i: any) => i.order_item_code),
    })).filter((x) => x.order_item_code.length);
    for (const requests of chunk(prepare, 100)) await cafe24Call(c, "PUT", "/orders", { shop_no: 1, requests });
    return orders.flatMap((o) => {
      const d = o.receivers?.[0] ?? {};
      return (o.items ?? []).filter((i: any) => /^N[12]0$/.test(i.order_status)).map((i: any): MarketOrderLine => ({
        parentOrderSn: o.order_id, orderSn: i.order_item_code, goodsId: String(i.product_no), skuId: i.variant_code ?? null, goodsName: i.product_name,
        spec: i.option_value || "기본", quantity: i.quantity, orderedAt: kstDate(o.payment_date ?? o.order_date) ?? new Date(), shipBy: null,
        recipient: { name: d.name ?? "", phone: d.cellphone || d.phone || "", postCode: d.zipcode ?? "", address: join(d.address1, d.address2), memo: d.shipping_message || undefined },
        ref: { orderId: o.order_id, itemCode: i.order_item_code },
      }));
    });
  },

  async canceled(c: Cafe24Creds, open: OpenOrder[]) {
    const out = new Set<string>();
    for (const ids of chunk([...new Set(open.map((o) => o.ref.orderId))], 50)) {
      const { orders = [] } = await cafe24Call(c, "GET", `/orders?${new URLSearchParams({ order_id: ids.join(","), embed: "items", limit: "500" })}`);
      for (const o of orders) for (const i of o.items ?? []) if (/^C4/.test(i.order_status)) out.add(i.order_item_code);
    }
    return out;
  },

  /** 아직 안 보낸 주문 품목의 상태 코드 C0·C1·C3 은 취소 신청·접수·처리 중, .11 은 거부. */
  async claims(c: Cafe24Creds, _since: Date, open: OpenOrder[]): Promise<MarketClaim[]> {
    const out: MarketClaim[] = [];
    for (const ids of chunk([...new Set(open.map((o) => o.ref.orderId))], 50)) {
      const { orders = [] } = await cafe24Call(c, "GET", `/orders?${new URLSearchParams({ order_id: ids.join(","), embed: "items", limit: "500" })}`);
      for (const o of orders) for (const i of o.items ?? []) if (/^C[013]/.test(i.order_status)) {
        out.push({ orderSn: i.order_item_code, kind: "cancel", state: i.order_status === "C11" ? "rejected" : "open", note: "" });
      }
    }
    return out;
  },

  async ship(c: Cafe24Creds, s: Shipment) {
    const { carriers = [] } = await cafe24Call(c, "GET", "/carriers?limit=100");
    const hit = carriers.find((x: any) => normalizeCarrier(x.shipping_carrier ?? "") === s.carrier);
    if (!hit) throw new MarketError(`카페24 쇼핑몰에 ${s.carrier}가 없어요. 카페24 배송업체 관리에서 추가한 뒤 다시 등록해 주세요`);
    await cafe24Call(c, "POST", `/orders/${s.ref.orderId}/shipments`, {
      shop_no: 1, request: { tracking_no: s.trackingNumber, shipping_company_code: hit.shipping_carrier_code, order_item_code: [s.ref.itemCode], status: "shipping" },
    });
  },
};

// ── 플레이오토 2.0 (여러 판매처 주문을 모아 둔 솔루션. 공식 오픈API) ──
// 판매처에서 주문을 걷고 송장을 전송하는 일은 플레이오토가 하고, 셀러픽은 플레이오토에 모인 주문을 읽고 송장을 적는다.

type PlayautoCreds = { authKey: string; apiKey: string };
const playautoTokens = new Map<string, { token: string; until: number }>();

async function playautoFetch(c: PlayautoCreds, method: string, path: string, body?: unknown, token?: string) {
  await turn(`playauto ${c.apiKey}`, 350);
  const { r, j } = await json(`https://openapi.playauto.io/api${path}`, {
    method, headers: { "x-api-key": c.apiKey, "Content-Type": "application/json", ...(token && { Authorization: `Token ${token}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok || j.error_code) {
    if (token) playautoTokens.delete(c.authKey + c.apiKey);
    throw new MarketError(`플레이오토 오류: ${why(r.status, [j.messages ?? j.message ?? r.status].flat().join(", "))}`);
  }
  return j;
}
async function playautoToken(c: PlayautoCreds) {
  const hit = playautoTokens.get(c.authKey + c.apiKey);
  if (hit && hit.until > Date.now()) return hit.token;
  const token = [await playautoFetch(c, "POST", "/auth", { authentication_key: c.authKey })].flat()[0]?.token;
  if (!token) throw new MarketError("플레이오토 인증 실패: 솔루션 인증키를 확인해 주세요");
  playautoTokens.set(c.authKey + c.apiKey, { token, until: Date.now() + 20 * 36e5 }); // 24시간짜리
  return token as string;
}
const playautoCall = async (c: PlayautoCreds, method: string, path: string, body?: unknown) => playautoFetch(c, method, path, body, await playautoToken(c));

/** 주문 하나씩(묶음 단위 아님) 끝까지 읽는다. 문서의 설명과 예시가 results·result 로 달라 둘 다 받는다. */
async function playautoOrders(c: PlayautoCreds, date_type: string, since: Date, status: string[]) {
  const out: any[] = [];
  for (let start = 0; start < 15_000; start += 500) {
    const j = await playautoCall(c, "POST", "/orders", {
      start, length: 500, orderby: "wdate asc", date_type, sdate: kstDay(since), edate: kstDay(new Date()), status, bundle_yn: false, masking_yn: false,
    });
    const rows = [j.results ?? j.result ?? []].flat();
    out.push(...rows);
    if (rows.length < 500) break;
  }
  return out;
}

const PLAYAUTO_MALLS: [RegExp, Platform][] = [
  [/테무|temu/i, "temu"], [/쿠팡/, "coupang"], [/스마트스토어/, "naver"], [/토스/, "toss"], [/[G지]마켓/i, "gmarket"], [/옥션/, "auction"],
  [/11번가/, "elevenst"], [/카카오|톡스토어/, "kakao"], [/카페24/, "cafe24"],
];
/** 플레이오토의 쇼핑몰 이름이 셀러픽에 직접 붙일 수 있는 판매처면 그 판매처. */
export const playautoMall = (shopName: string) => PLAYAUTO_MALLS.find(([re]) => re.test(shopName))?.[1] ?? null;

export const playauto = {
  check: (c: PlayautoCreds) => { playautoTokens.delete(c.authKey + c.apiKey); return playautoToken(c); },

  /** 주문확인까지 끝난 '신규주문'만 읽는다. 상태는 송장을 넣을 때까지 그대로 둔다. */
  async fetchNew(c: PlayautoCreds, since: Date): Promise<MarketOrderLine[]> {
    return (await playautoOrders(c, "wdate", since, ["신규주문"])).map((o) => ({
      parentOrderSn: String(o.shop_ord_no_real || o.shop_ord_no), orderSn: String(o.uniq),
      goodsId: o.shop_sale_no ? `${o.shop_cd}:${o.shop_sale_no}` : null, skuId: o.shop_sku_cd || null, goodsName: o.shop_sale_name,
      spec: (o.shop_opt_name || "기본") + (o.shop_add_opt_name ? ` / 추가: ${o.shop_add_opt_name}` : ""), quantity: Number(o.sale_cnt) || 1,
      orderedAt: kstDate(o.pay_time) ?? kstDate(o.ord_time) ?? new Date(), shipBy: null,
      recipient: { name: o.to_name ?? "", phone: o.to_htel || o.to_tel || "", postCode: o.to_zipcd ?? "", address: join(o.to_addr1, o.to_addr2), memo: o.ship_msg || undefined },
      ref: { uniq: String(o.uniq), mall: o.shop_name },
    }));
  },

  async canceled(c: PlayautoCreds, open: OpenOrder[]) {
    const gone = new Set((await playautoOrders(c, "ord_status_mdate", new Date(Date.now() - 14 * 864e5), ["취소완료"])).map((o) => String(o.uniq)));
    return new Set(open.map((o) => o.orderSn).filter((sn) => gone.has(sn)));
  },

  async claims(c: PlayautoCreds, since: Date): Promise<MarketClaim[]> {
    return (await playautoOrders(c, "ord_status_mdate", since, ["취소요청", "반품요청", "교환요청"])).map((o) => ({
      orderSn: String(o.uniq), kind: /^취소/.test(o.ord_status) ? "cancel" : /^반품/.test(o.ord_status) ? "return" : "exchange", state: "open", note: "",
    }));
  },

  /** 송장은 묶음번호 단위라, 여러 주문이 묶여 있으면 이 주문만 떼어 낸 뒤 출고지시하고 송장을 적어 출고완료로 바꾼다. */
  async ship(c: PlayautoCreds, s: Shipment) {
    const uniq = String(s.ref.uniq);
    const rows = [(await playautoCall(c, "GET", `/order/${uniq}`)).order_data ?? []].flat();
    const o = rows.find((x) => String(x.uniq) === uniq);
    if (!o) throw new MarketError("플레이오토에서 주문을 찾을 수 없어요");
    if (/^(취소|반품|교환|맞교환)/.test(o.ord_status)) throw new MarketError(`플레이오토에서 '${o.ord_status}' 상태인 주문이에요. 플레이오토에서 확인해 주세요`);
    if (o.invoice_no === s.trackingNumber && /^(출고완료|배송|구매결정|판매완료)/.test(o.ord_status)) return; // 앞선 시도가 이미 들어갔다
    // 이름이 비슷한 해외 택배사가 섞여 있을 수 있어 가장 짧은 이름을 고른다.
    const carr_no = [(await playautoCall(c, "GET", "/carriers"))].flat().filter((x) => normalizeCarrier(x.carrier_name ?? "") === s.carrier)
      .sort((a, b) => a.carrier_name.length - b.carrier_name.length)[0]?.carrier_code;
    if (carr_no === undefined) throw new MarketError(`플레이오토에는 "${s.carrier}"로 송장을 등록할 수 없어요. 플레이오토에서 직접 넣어 주세요`);
    let bundle_no = o.bundle_no;
    if (rows.length > 1) {
      const d = [await playautoCall(c, "PUT", "/order/divide", { uniqList: [uniq] })].flat()[0];
      bundle_no = [d?.results ?? d?.result ?? []].flat().find((x: any) => String(x.uniq) === uniq)?.new_bundle_no;
      if (!bundle_no) throw new MarketError("플레이오토에서 묶음 주문을 나누지 못했어요. 다시 등록해 주세요");
    }
    if (o.ord_status === "신규주문") await playautoCall(c, "PUT", "/order/instruction", { bundle_codes: [bundle_no], auto_bundle: false });
    const j = await playautoCall(c, "PUT", "/order/setInvoice", {
      orders: [{ bundle_no, carr_no: String(carr_no), invoice_no: s.trackingNumber }], overwrite: true, change_complete: true,
    });
    const hit = [j.results ?? j].flat()[0];
    if (hit?.result !== "성공") throw new MarketError(`플레이오토 송장 등록 실패: ${[hit?.messages ?? hit?.message ?? "응답을 읽을 수 없어요"].flat().join(", ")}`);
  },
};
