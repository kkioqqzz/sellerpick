import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));

const { sql, withSeller } = await import("@/lib/db");
const { signUp } = await import("@/lib/auth");
const { encrypt } = await import("@/lib/crypto");
const { createManual } = await import("@/lib/products");
const { createSupplier } = await import("@/lib/suppliers");
const { runAutoOrder, listOrders, linkOrderProduct, submitTracking, syncOrders } = await import("@/lib/orders");
const { coupangAuth, naverSign } = await import("@/lib/markets");

afterAll(() => sql.end());
afterEach(() => vi.unstubAllGlobals());

type Call = { method: string; url: string; body: any };
/** 판매처 서버 흉내: 주소 조각 → 응답. 부른 기록을 남긴다. */
function fakeMarket(routes: [RegExp, (c: Call) => unknown][]) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const body = typeof init.body === "string" ? (init.body.startsWith("{") ? JSON.parse(init.body) : init.body) : init.body;
    const c = { method: init.method ?? "GET", url: String(url), body };
    calls.push(c);
    const hit = routes.find(([re]) => re.test(`${c.method} ${c.url}`));
    if (!hit) return new Response(JSON.stringify({ message: "없는 주소" }), { status: 404 });
    return new Response(JSON.stringify(hit[1](c)), { status: 200 });
  });
  return calls;
}

async function sellerWith(email: string, platform: "coupang" | "naver", creds: object) {
  const s = await signUp(email, "pw-12345678", "M");
  await sql`update sellers set plan = 'standard' where id = ${s}`;
  await withSeller(s, (tx) => tx`
    insert into store_connections (seller_id, platform, creds_enc, test_mode) values (${s}, ${platform}, ${encrypt(JSON.stringify(creds))}, false)`);
  const sup = await createSupplier(s, { name: "공급", connectType: "link", email: null, memo: "" });
  const pid = await createManual(s, { title: "텀블러", priceKrw: 12900, costKrw: 7000, stock: 5, images: [], sourceText: "", supplierId: sup });
  return { s, pid };
}

describe("서명", () => {
  it("쿠팡 HMAC: 날짜+메서드+경로+쿼리", () => {
    const h = coupangAuth({ vendorId: "A1", accessKey: "ak", secretKey: "sk" }, "GET", "/p", "a=1", new Date("2026-12-17T09:08:07Z"));
    expect(h).toMatch(/^CEA algorithm=HmacSHA256, access-key=ak, signed-date=261217T090807Z, signature=[0-9a-f]{64}$/);
  });
  it("네이버: bcrypt(클라이언트ID_시각, 시크릿) 을 base64", () => {
    const sign = naverSign({ clientId: "id", clientSecret: "$2a$04$abcdefghijklmnopqrstuu" }, 1706671059230);
    expect(Buffer.from(sign, "base64").toString()).toMatch(/^\$2a\$04\$abcdefghijklmnopqrstu/);
  });
});

describe("쿠팡", () => {
  it("결제완료 주문을 가져와 상품준비중으로 넘기고, 상품을 이으면 발주·송장이 쿠팡으로 간다", async () => {
    const { s, pid } = await sellerWith("mk-cp@test.kr", "coupang", { vendorId: "A00012345", accessKey: "ak", secretKey: "sk" });
    const sheet = {
      shipmentBoxId: 111, orderId: 999000111, orderedAt: "2026-12-17T10:00:00", status: "ACCEPT",
      receiver: { name: "홍길동", safeNumber: "0502-1234-5678", addr1: "서울 중구", addr2: "1층", postCode: "04500" },
      orderItems: [{ vendorItemId: 77, sellerProductId: 5005, sellerProductName: "쿠팡 텀블러", vendorItemName: "블랙", shippingCount: 2, cancelCount: 0 }],
    };
    const calls = fakeMarket([
      [/GET .*ordersheets\?.*status=ACCEPT/, () => ({ code: 200, data: [sheet] })],
      [/GET .*ordersheets\?.*status=INSTRUCT/, () => ({ code: 200, data: [sheet] })],
      [/returnRequests/, () => ({ code: 200, data: [] })],
      [/PATCH .*acknowledgement/, () => ({ code: 200, data: { responseCode: 0 } })],
      [/GET .*ordersheets\/111/, () => ({ code: 200, data: sheet })],
      [/POST .*orders\/invoices/, () => ({ code: 200, data: { responseCode: 0, responseList: [{ shipmentBoxId: 111, succeed: true }] } })],
    ]);
    expect(await syncOrders(s, "standard")).toBe(1);
    expect(await syncOrders(s, "standard")).toBe(0); // 같은 주문은 다시 안 들어옴
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ vendorId: "A00012345", shipmentBoxIds: [111] });
    expect(calls[0].url).toContain("/v2/providers/openapi/apis/api/v5/vendors/A00012345/ordersheets");

    let [o] = await listOrders(s);
    expect([o.platform, o.quantity, o.product_id, o.temu_parent_order_sn]).toEqual(["coupang", 2, null, "999000111"]);
    await linkOrderProduct(s, o.id, pid);
    expect((await withSeller(s, (tx) => tx`select * from product_links`))[0].market_goods_id).toBe("5005");

    await runAutoOrder(s, "standard");
    [o] = await listOrders(s);
    await submitTracking(s, o.po_id!, "CJ대한통운", "6012-3456-7890");
    const inv = calls.find((c) => c.url.endsWith("/orders/invoices"))!.body;
    expect(inv.orderSheetInvoiceApplyDtos[0]).toMatchObject({ shipmentBoxId: 111, orderId: 999000111, vendorItemId: 77, deliveryCompanyCode: "CJGLS", invoiceNumber: "601234567890" });
    expect((await listOrders(s))[0].po_status).toBe("pushed");
  });

  it("쿠팡에서 다 취소된 항목은 취소로 반영하고, 송장 실패는 이유를 남긴다", async () => {
    const { s, pid } = await sellerWith("mk-cp2@test.kr", "coupang", { vendorId: "A2", accessKey: "ak", secretKey: "sk" });
    const item = { vendorItemId: 1, sellerProductId: 9, sellerProductName: "컵", shippingCount: 1, cancelCount: 0 };
    const sheet = (id: number, cancel = 0) => ({ shipmentBoxId: id, orderId: id * 10, orderedAt: "2026-12-17T10:00:00", receiver: { addr1: "서울 중구 1" }, orderItems: [{ ...item, cancelCount: cancel }] });
    let canceled = false;
    const calls = fakeMarket([
      [/ordersheets\?.*status=ACCEPT/, () => ({ data: canceled ? [] : [sheet(1), sheet(2)] })],
      [/ordersheets\?/, () => ({ data: [sheet(1), sheet(2)] })],
      [/returnRequests/, () => ({ data: [] })],
      [/acknowledgement/, () => ({ data: {} })],
      [/ordersheets\/1$/, () => ({ data: sheet(1, canceled ? 1 : 0) })],
      [/ordersheets\/2$/, () => ({ data: sheet(2) })],
      [/invoices/, () => ({ data: { responseList: [{ succeed: false, resultMessage: "송장번호 형식 오류" }] } })],
    ]);
    await syncOrders(s, "standard");
    canceled = true;
    await syncOrders(s, "standard");
    const os = await listOrders(s);
    expect(os.find((o) => o.temu_order_sn === "1-1")!.status).toBe("canceled");
    const live = os.find((o) => o.temu_order_sn === "2-1")!;
    await linkOrderProduct(s, live.id, pid);
    await runAutoOrder(s, "standard");
    await submitTracking(s, (await listOrders(s)).find((o) => o.id === live.id)!.po_id!, "한진택배", "123456789012");
    const after = (await listOrders(s)).find((o) => o.id === live.id)!;
    expect([after.po_status, after.push_error]).toEqual(["push_failed", "쿠팡 송장 등록 실패: 송장번호 형식 오류"]);
    expect(calls.some((c) => c.url.includes("invoices"))).toBe(true);
  });
});

describe("네이버 스마트스토어(승인 뒤 켰을 때)", () => {
  beforeEach(() => vi.stubEnv("NAVER_API_APPROVED", "1"));
  afterEach(() => vi.unstubAllEnvs());
  it("결제완료 상품주문을 가져와 발주 확인하고, 발송 기한을 쓰고, 발송 처리를 보낸다", async () => {
    const secret = "$2a$04$abcdefghijklmnopqrstuu";
    const { s, pid } = await sellerWith("mk-nv@test.kr", "naver", { clientId: "cid", clientSecret: secret });
    const detail = (status = "PAYED") => ({
      order: { orderId: "2026121700001", paymentDate: "2026-12-17T10:00:00.000+09:00" },
      productOrder: {
        productOrderId: "2026121712345678", productOrderStatus: status, placeOrderStatus: "NOT_YET", productId: "8800",
        productName: "네이버 텀블러", productOption: "색상: 블랙", quantity: 1, remainQuantity: 1,
        shippingDueDate: "2026-12-19T23:59:59.000+09:00",
        shippingAddress: { name: "김철수", tel1: "010-2222-3333", zipCode: "06236", baseAddress: "서울 강남구", detailedAddress: "2층" },
      },
    });
    const calls = fakeMarket([
      [/POST .*oauth2\/token/, () => ({ access_token: "tok", expires_in: 10800 })],
      [/last-changed-statuses/, () => ({ data: { lastChangeStatuses: [{ productOrderId: "2026121712345678", productOrderStatus: "PAYED" }] } })],
      [/product-orders\/query/, () => ({ data: [detail()] })],
      [/product-orders\/confirm/, () => ({ data: { successProductOrderInfos: [] } })],
      [/product-orders\/dispatch/, () => ({ data: { successProductOrderIds: ["2026121712345678"] } })],
    ]);
    expect(await syncOrders(s, "standard")).toBe(1);
    const tokenCall = calls.find((c) => c.url.endsWith("/oauth2/token"))!;
    expect(String(tokenCall.body)).toContain("type=SELF");
    expect(calls.find((c) => c.url.endsWith("/confirm"))!.body).toEqual({ productOrderIds: ["2026121712345678"] });
    expect(calls.filter((c) => c.url.includes("/oauth2/token"))).toHaveLength(1); // 토큰은 재사용

    let [o] = await listOrders(s);
    expect(o.platform).toBe("naver");
    expect(new Date(o.ship_by).toISOString()).toBe("2026-12-19T14:59:59.000Z"); // 네이버가 준 발송 기한
    await linkOrderProduct(s, o.id, pid);
    await runAutoOrder(s, "standard");
    [o] = await listOrders(s);
    await submitTracking(s, o.po_id!, "롯데택배", "234567890123");
    const d = calls.find((c) => c.url.endsWith("/dispatch"))!.body.dispatchProductOrders[0];
    expect(d).toMatchObject({ productOrderId: "2026121712345678", deliveryMethod: "DELIVERY", deliveryCompanyCode: "HYUNDAI", trackingNumber: "234567890123" });
    expect((await listOrders(s))[0].po_status).toBe("pushed");
  });

  it("한 판매처가 실패해도 다른 판매처 주문은 들어오고, 실패는 연결에 남는다", async () => {
    const { s } = await sellerWith("mk-both@test.kr", "naver", { clientId: "bad", clientSecret: "$2a$04$abcdefghijklmnopqrstuu" });
    await withSeller(s, (tx) => tx`
      insert into store_connections (seller_id, platform, creds_enc, test_mode) values (${s}, 'coupang', ${encrypt(JSON.stringify({ vendorId: "A3", accessKey: "a", secretKey: "b" }))}, false)`);
    fakeMarket([
      [/ordersheets\?.*status=INSTRUCT/, () => ({ data: [{ shipmentBoxId: 5, orderId: 50, receiver: { addr1: "서울 중구 1" }, orderItems: [{ vendorItemId: 1, sellerProductName: "x", shippingCount: 1 }] }] })],
      [/(ordersheets|returnRequests)\?/, () => ({ data: [] })],
      [/acknowledgement/, () => ({ data: {} })],
      [/ordersheets\/5/, () => ({ data: {} })],
    ]); // 네이버 토큰 주소는 404
    expect(await syncOrders(s, "standard")).toBe(1);
    const conns = await withSeller(s, (tx) => tx`select platform, last_sync_error from store_connections order by platform`);
    expect(conns[0].last_sync_error).toBeNull();
    expect(conns[1].last_sync_error).toContain("스마트스토어 인증 실패");
  });
});
