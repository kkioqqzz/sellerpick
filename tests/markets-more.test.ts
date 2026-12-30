import fs from "node:fs";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

const mails: any[] = [];
let mailFails = false;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));
vi.mock("@/lib/mailer", () => ({ sendMail: async (m: any) => { if (mailFails) throw new Error("smtp"); mails.push(m); return true; } }));

const { sql, withSeller } = await import("@/lib/db");
const { signUp } = await import("@/lib/auth");
const { decrypt, encrypt } = await import("@/lib/crypto");
const { createManual } = await import("@/lib/products");
const { createSupplier, setSupplierMail } = await import("@/lib/suppliers");
const { delayOrder, insertOrder, linkOrderProduct, listOrders, marketName, runAutoOrder, sendScheduled, submitTracking, syncOrders } = await import("@/lib/orders");
const { importOrders, ledgerSheet, parseOrders, trackingExports, trackingSheet } = await import("@/lib/order-import");
const { checkMarket, market } = await import("@/lib/markets");
const { esmJwt, isMallId, xmlOrders } = await import("@/lib/markets-more");
const { saveAutomation } = await import("@/lib/automation");
const { dueSlot } = await import("@/lib/schedule");
const { DELAY_REASONS, kstDate } = await import("@/lib/market-base");
const { encodeCp949, readBook, readTable } = await import("@/lib/order-sheet");

afterAll(() => sql.end());
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); mails.length = 0; mailFails = false; });

type Call = { method: string; url: string; body: any; headers: any };
function fake(routes: [RegExp, (c: Call) => unknown][]) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    const c = { method: init.method ?? "GET", url: String(url), body, headers: init.headers };
    calls.push(c);
    const hit = routes.find(([re]) => re.test(`${c.method} ${c.url}`));
    if (!hit) return new Response("{}", { status: 404 });
    const out = hit[1](c);
    return Buffer.isBuffer(out) ? new Response(new Uint8Array(out)) : new Response(JSON.stringify(out));
  });
  return calls;
}
const recent = () => new Date(Date.now() - 36e5).toISOString();
const since = () => new Date(Date.now() - 3 * 864e5);
const shipment = (o: { orderSn: string; parentOrderSn: string; ref: any }, carrier: string) =>
  ({ ...o, goodsId: null, skuId: null, quantity: 1, carrier, trackingNumber: "601234567890" });

async function seller(email: string, plan = "standard", supplier: { connectType: "email" | "link"; email: string | null } = { connectType: "link", email: null }) {
  const s = await signUp(email, "pw-12345678", "M");
  await sql`update sellers set plan = ${plan} where id = ${s}`;
  const sup = await createSupplier(s, { name: "한빛", memo: "", ...supplier });
  const pid = await createManual(s, { title: "텀블러", priceKrw: 12900, costKrw: 7000, stock: 5, images: [], sourceText: "", supplierId: sup });
  return { s, sup, pid };
}

describe("토스쇼핑", () => {
  it("결제완료를 상품준비중으로 넘기고, 발송 기한·송장이 맞게 오간다", async () => {
    const { s, pid } = await seller("mm-toss@test.kr");
    await withSeller(s, (tx) => tx`insert into store_connections (seller_id, platform, creds_enc, test_mode) values (${s}, 'toss', ${encrypt(JSON.stringify({ clientId: "t1", clientSecret: "x" }))}, false)`);
    const row = {
      orderedAt: "2026-12-21T10:00:00", shippingDeadlineAt: "2026-12-23", orderId: 1, orderProductId: 11, productId: 500, productItemId: 9, receiverName: "홍길동", receiverPhone: "0502-1",
      address: "서울", detailAddress: "1층", zipCode: "04500", shippingNote: "문 앞", productName: "토스 컵", optionName: "", quantity: 2,
    };
    const calls = fake([
      [/oauth2.cert.toss.im/, () => ({ access_token: "tok", expires_in: 1000 })],
      [/orders\/v2\?status=PAID/, () => ({ resultType: "SUCCESS", success: { results: [row] } })],
      [/orders\/v2\?status=PREPARING/, () => ({ resultType: "SUCCESS", success: { results: [] } })],
      [/GET .*orders\/products\/11/, () => ({ resultType: "SUCCESS", success: { orderProductStatus: "PREPARING_PRODUCT" } })],
      [/PUT .*orders\/products\/(status|delivery)/, () => ({ resultType: "SUCCESS", success: {} })],
    ]);
    expect(await syncOrders(s, "standard")).toBe(1);
    expect(calls.find((c) => c.url.endsWith("/products/status"))!.body).toEqual({ orderProductIds: [11], status: "PREPARING_PRODUCT" });
    let [o] = await listOrders(s);
    expect([o.platform, o.spec, new Date(o.ship_by).toISOString()]).toEqual(["toss", "기본", "2026-12-23T14:59:59.000Z"]);
    await linkOrderProduct(s, o.id, pid);
    await runAutoOrder(s, "standard");
    [o] = await listOrders(s);
    await submitTracking(s, o.po_id!, "GS Postbox", "601234567890");
    expect(calls.find((c) => c.url.endsWith("/delivery"))!.body).toEqual({ orderProductId: 11, deliveryCompany: "GS25편의점택배", trackingNumber: "601234567890" });
    expect((await listOrders(s))[0].po_status).toBe("pushed");
  });

  it("연결을 끈 판매처의 송장은 등록된 척하지 않는다", async () => {
    const { s } = await seller("mm-off@test.kr");
    const { insertOrder } = await import("@/lib/orders");
    await withSeller(s, async (tx) => insertOrder(tx, s, "toss", {
      parentOrderSn: "1", orderSn: "1", goodsId: null, skuId: null, goodsName: "컵", spec: "기본", quantity: 1, isTest: false,
      productId: (await tx`select id from products`)[0].id, recipient: { name: "홍길동", phone: "01012345678", postCode: "", address: "서울 중구 1" },
    }));
    await runAutoOrder(s, "standard");
    await submitTracking(s, (await listOrders(s))[0].po_id!, "한진택배", "601234567890");
    const [o] = await listOrders(s);
    expect([o.po_status, o.push_error]).toEqual(["push_failed", expect.stringContaining("토스쇼핑 연결이 꺼져")]);
  });
});

describe("G마켓·옥션", () => {
  const creds = { sellerId: "sel", masterId: "mst", secretKey: "sec" };
  it("JWT 머리·내용", () => {
    const [h, p] = esmJwt(creds, "G", "x.kr").split(".").map((v) => { try { return JSON.parse(Buffer.from(v, "base64url").toString()); } catch { return v; } });
    expect(h).toEqual({ alg: "HS256", typ: "JWT", kid: "mst" });
    expect(p).toEqual({ iss: "x.kr", sub: "sell", aud: "sa.esmplus.com", ssi: "G:sel" });
  });
  it("주문확인 뒤 배송준비중 목록을 읽고, 주문조회는 5초 간격을 지킨다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    const at: number[] = [];
    const row = (n: number, extra = {}) => ({ OrderNo: n, PayNo: 7, PayDate: recent(), SiteGoodsNo: "g1", GoodsName: "컵", ContrAmount: 1, HpNo: "0502", DelFullAddress: "서울 1", ItemOptionSelectList: [{ ItemOptionValue: "블랙", ItemOptionOrderCnt: 1 }], ...extra });
    const calls = fake([
      [/RequestOrders/, (c) => { at.push(Date.now()); return { ResultCode: 0, Data: { RequestOrders: c.body.orderStatus === 1 ? [row(1), row(2, { IsGiftOrder: true, GiftOrderStatus: 1 })] : [row(1), row(3, { HpNo: null, PayDate: new Date().toISOString() })] } }; }],
      [/OrderCheck\/1$/, () => ({ ResultCode: 0, Data: {} })],
      [/ShippingInfo/, () => ({ ResultCode: 0 })],
      [/GetDeliveryStatus/, () => ({ ResultCode: 0, Data: [{ OrderNo: 1, Status: 6 }] })],
    ]);
    const m = { platform: "gmarket" as const, creds };
    const got = market.fetchNew(m, since());
    await vi.advanceTimersByTimeAsync(6000);
    const lines = await got;
    expect(lines.map((l) => [l.orderSn, l.spec])).toEqual([["1", "블랙"]]); // 선물 수락 대기·연락처 아직 없는 주문은 다음에
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(5000);
    expect(calls.filter((c) => c.url.includes("OrderCheck"))).toHaveLength(1);
    expect(await market.canceled(m, lines)).toEqual(new Set(["1"]));
    await market.ship(m, shipment(lines[0], "CJ대한통운"));
    expect(calls.at(-1)!.body).toMatchObject({ OrderNo: 1, DeliveryCompanyCode: 10013, InvoiceNo: "601234567890" });
  });
});

describe("11번가", () => {
  const xml = (inner: string) => encodeCp949(`<?xml version="1.0" encoding="euc-kr"?><ns2:orders xmlns:ns2="x">${inner}</ns2:orders>`);
  const order = (seq: number, dlv = 5) => `<ns2:order><ordNo>20261221</ordNo><ordPrdSeq>${seq}</ordPrdSeq><dlvNo>${dlv}</dlvNo><prdNo>77</prdNo><prdNm><![CDATA[컵 & 접시]]></prdNm><ordQty>3</ordQty><ordStlEndDt>2026-12-21 10:00:00</ordStlEndDt><rcvrNm>홍길동</rcvrNm><rcvrPrtblNo>010-1</rcvrPrtblNo><rcvrBaseAddr>서울</rcvrBaseAddr></ns2:order>`;
  const m = { platform: "elevenst" as const, creds: { apiKey: "k" } };
  it("한글 XML을 읽고, 묶음 배송은 상품별로 나눠 송장을 보낸다", async () => {
    const calls = fake([
      [/complete\//, () => xml(order(1))],
      [/packaging\/\d+\/\d+$/, () => xml(order(1) + order(2))],
      [/reqpackaging/, () => xml("<ns2:result_code>0</ns2:result_code>")],
      [/canceledorders/, () => xml(order(2))],
      [/reqdelivery/, () => xml("<ns2:result_code>0</ns2:result_code>")],
    ]);
    const lines = await market.fetchNew(m, since());
    expect(lines.map((l) => [l.orderSn, l.goodsName, l.quantity, l.recipient.name])).toEqual([["20261221-1", "컵 & 접시", 3, "홍길동"], ["20261221-2", "컵 & 접시", 3, "홍길동"]]);
    expect(await market.canceled(m, lines)).toEqual(new Set(["20261221-2"]));
    await market.ship(m, shipment(lines[0], "한진택배"));
    expect(calls.at(-1)!.url).toMatch(/\/reqdelivery\/\d{12}\/01\/00011\/601234567890\/5\/Y\/20261221\/1$/);
  });
  it("주문 없음은 빈 목록, 키 오류는 오류", async () => {
    fake([[/./, () => xml("<ns2:result_code>-1</ns2:result_code><ns2:result_text>조회된 결과가 없습니다.</ns2:result_text>")]]);
    expect(await market.fetchNew(m, since())).toEqual([]);
    fake([[/./, () => xml("<ns2:result_code>-997</ns2:result_code><ns2:result_text>등록된 API 정보가 존재하지 않습니다.</ns2:result_text>")]]);
    await expect(market.fetchNew(m, since())).rejects.toThrow("11번가 오류: 등록된");
    expect(xmlOrders("<order><a>1</a></order>")).toEqual([{ a: "1" }]);
  });
});

describe("카카오톡 스토어", () => {
  it("배송요청을 주문확인하고 상세로 주문을 만든다", async () => {
    vi.stubEnv("KAKAO_ADMIN_KEY", "adm");
    const status = { v: "ShippingWaiting" };
    const calls = fake([
      [/paidAt.*orderStatus=ShippingRequest/, () => ({ contents: [{ orderId: 5 }] })],
      [/paidAt/, () => ({ contents: [] })],
      [/status\/confirm/, () => ({})],
      [/orders\/bulk/, () => ({ content: [{ id: 5, orderBase: { status: status.v, paymentId: 1, paidAt: "20261221100000" }, orderProduct: { id: 3, name: "컵", quantity: 1 }, orderDeliveryRequest: { receiverName: "홍", receiverMobileNumber: "010", receiverAddress: "서울" } }] })],
      [/invoices/, () => ({})],
    ]);
    const m = { platform: "kakao" as const, creds: { sellerKey: "sk" } };
    const lines = await market.fetchNew(m, since());
    expect(lines).toHaveLength(1);
    expect(lines[0].orderedAt.toISOString()).toBe("2026-12-21T01:00:00.000Z");
    expect(calls[0].headers).toMatchObject({ Authorization: "KakaoAK adm", "Target-Authorization": "KakaoAK sk" });
    expect(calls.find((c) => c.url.endsWith("/confirm"))!.body).toEqual({ orderIds: [5] });
    await market.ship(m, shipment(lines[0], "롯데택배"));
    expect(calls.at(-1)!.body[0]).toMatchObject({ orderId: 5, deliveryInvoiceInfo: { deliveryCompanyCode: "LOTTE" } });
    await expect(market.ship(m, shipment(lines[0], "CU편의점택배"))).rejects.toThrow("송장을 등록할 수 없어요");
    status.v = "ShippingCancelComplete";
    expect(await market.canceled(m, lines)).toEqual(new Set(["5"]));
  });
});

describe("카페24", () => {
  it("토큰을 갱신해 저장하고, 다른 마켓에서 모아 온 주문은 뺀다", async () => {
    vi.stubEnv("CAFE24_CLIENT_ID", "cid"); vi.stubEnv("CAFE24_CLIENT_SECRET", "sec");
    const { s, pid } = await seller("mm-c24@test.kr");
    await withSeller(s, (tx) => tx`insert into store_connections (seller_id, platform, creds_enc, test_mode) values (${s}, 'cafe24', ${encrypt(JSON.stringify({ mallId: "myshop", accessToken: "old", accessUntil: 0, refreshToken: "r1" }))}, false)`);
    const item = { order_item_code: "O1-01", product_no: 8, product_name: "컵", option_value: "", quantity: 1, order_status: "N10" };
    const order = { order_id: "O1", payment_date: "2026-12-21T10:00:00+09:00", order_place_id: "self", items: [item], receivers: [{ name: "홍길동", cellphone: "010", address1: "서울" }] };
    const calls = fake([
      [/oauth\/token/, () => ({ access_token: "new", refresh_token: "r2", expires_at: new Date(Date.now() + 72e5).toISOString() })],
      [/GET .*\/orders\?/, () => ({ orders: [order, { ...order, order_id: "C9", order_place_id: "coupang" }] })],
      [/PUT .*\/orders$/, () => ({})],
      [/carriers/, () => ({ carriers: [{ shipping_carrier: "우체국택배", shipping_carrier_code: "0012" }] })],
      [/shipments/, () => ({})],
    ]);
    expect(await syncOrders(s, "standard")).toBe(1);
    expect(calls.filter((c) => c.url.includes("oauth/token"))).toHaveLength(1);
    const [conn] = await withSeller(s, (tx) => tx`select creds_enc from store_connections`);
    expect(JSON.parse(decrypt(conn.creds_enc))).toMatchObject({ mallId: "myshop", accessToken: "new", refreshToken: "r2" });
    expect(calls.find((c) => c.method === "PUT")!.body.requests).toEqual([{ order_id: "O1", process_status: "prepare", order_item_code: ["O1-01"] }]);
    await linkOrderProduct(s, (await listOrders(s))[0].id, pid);
    await runAutoOrder(s, "standard");
    await submitTracking(s, (await listOrders(s))[0].po_id!, "우체국택배", "601234567890");
    expect(calls.at(-1)!.body.request).toMatchObject({ shipping_company_code: "0012", order_item_code: ["O1-01"] });
    expect(["myshop", "a.evil.com/", "x@y", ""].map(isMallId)).toEqual([true, false, false, false]);
  });
});

describe("플레이오토", () => {
  const order = {
    uniq: "900", bundle_no: "B1", ord_status: "신규주문", shop_name: "에이블리", shop_cd: "Z1", shop_ord_no: "AB-1", shop_sale_no: "77", shop_sale_name: "컵", shop_opt_name: "", sale_cnt: 2,
    pay_time: "2026-12-21 10:00:00", to_name: "홍길동", to_tel: "", to_htel: "010-1", to_zipcd: "04500", to_addr1: "서울", to_addr2: "1층", ship_msg: "",
  };
  it("신규주문을 읽고, 직접 연결한 판매처와 이미 들어온 주문은 빼고, 묶음은 떼어 송장을 넣는다", async () => {
    const { s, pid } = await seller("mm-pa@test.kr");
    await withSeller(s, async (tx) => {
      await tx`insert into store_connections (seller_id, platform, creds_enc, test_mode) values
        (${s}, 'playauto', ${encrypt(JSON.stringify({ authKey: "a", apiKey: "k" }))}, false),
        (${s}, 'elevenst', ${encrypt(JSON.stringify({ apiKey: "e" }))}, false)`;
      await insertOrder(tx, s, "file", { parentOrderSn: "SS-9", orderSn: "SS-9", goodsId: null, skuId: null, productId: null, isTest: false, goodsName: "컵", spec: "기본", quantity: 1, recipient: { name: "홍", phone: "010", postCode: "", address: "서울" }, ref: { mall: "SSG" } });
    });
    let canceled: any[] = [], invoice: any = { result: "성공" };
    const calls = fake([
      [/11st/, () => Buffer.from("<ns2:orders/>")],
      [/\/auth$/, () => [{ token: "tk", sol_no: 1 }]],
      [/POST .*\/orders$/, (c) => ({ results: c.body.status[0] === "신규주문" ? [order, { ...order, uniq: "901", shop_name: "11번가" }, { ...order, uniq: "902", shop_name: "SSG", shop_ord_no: "SS-9" }] : canceled })],
      [/GET .*\/order\/900/, () => ({ order_data: [order, { ...order, uniq: "950" }] })],
      [/\/carriers/, () => [{ carrier_code: 99, carrier_name: "CJ대한통운 국제특송" }, { carrier_code: 4, carrier_name: "대한통운" }]],
      [/divide/, () => [{ result: [{ uniq: "900", old_bundle_no: "B1", new_bundle_no: "B2" }] }]],
      [/instruction/, () => ({ results: "성공" })],
      [/setInvoice/, () => [invoice]],
    ]);
    expect(await syncOrders(s, "standard")).toBe(1);
    expect(await syncOrders(s, "standard")).toBe(0);
    expect(calls.filter((c) => c.url.endsWith("/auth"))).toHaveLength(1);
    expect(calls.find((c) => c.url.endsWith("/orders"))!.headers).toMatchObject({ "x-api-key": "k", Authorization: "Token tk" });
    const o = (await listOrders(s)).find((x) => x.platform === "playauto")!;
    expect([marketName(o), o.temu_parent_order_sn, o.temu_goods_id, o.quantity]).toEqual(["에이블리", "AB-1", "Z1:77", 2]);
    await linkOrderProduct(s, o.id, pid);
    await runAutoOrder(s, "standard");
    const row = async () => (await listOrders(s)).find((x) => x.id === o.id)!;
    invoice = { result: "실패", error_code: "e2001", messages: ["묶음 없음"] };
    await submitTracking(s, (await row()).po_id!, "CJ대한통운", "601234567890");
    expect(await row()).toMatchObject({ po_status: "push_failed", push_error: "플레이오토 송장 등록 실패: 묶음 없음" });
    invoice = { result: "성공" };
    await submitTracking(s, (await row()).po_id!, "CJ대한통운", "601234567890");
    expect((await row()).po_status).toBe("pushed");
    expect(calls.find((c) => c.url.endsWith("/instruction"))!.body).toEqual({ bundle_codes: ["B2"], auto_bundle: false });
    expect(calls.at(-1)!.body).toEqual({ orders: [{ bundle_no: "B2", carr_no: "4", invoice_no: "601234567890" }], overwrite: true, change_complete: true });
    canceled = [{ uniq: "900" }];
    expect(await market.canceled({ platform: "playauto", creds: { authKey: "a", apiKey: "k" } }, [{ orderSn: "900", parentOrderSn: "AB-1", ref: {} }, { orderSn: "7", parentOrderSn: "x", ref: {} }])).toEqual(new Set(["900"]));
  }, 20_000);
});

describe("기타 판매처 엑셀", () => {
  const head = "상품주문번호,주문상태,주문일시,상품명,옵션정보,수량,수취인명,수취인연락처1,우편번호,기본배송지,상세배송지,배송메세지,구매자명,구매자연락처";
  const row = (no: string, goods: string, st = "결제완료", qty = 1) => `${no},${st},2026-12-21 10:00,${goods},,${qty},홍길동,01012345678,04500,서울 중구 세종대로 1,2층,문 앞,김구매,01099998888`;
  const csv = (...r: string[]) => Buffer.from([head, ...r].join("\r\n"));

  it("다시 올려도 한 번만 들어가고, 송장 파일로 내보내면 끝난다", async () => {
    const { s, pid } = await seller("mm-file@test.kr");
    const file = csv(row("A1", "컵"), row("A1", "접시"), row("A2", "컵", "취소완료"), row("A3", ""), row("A4", "컵"), row("A4", "컵", "결제완료", 2));
    const r = await importOrders(s, "standard", "롯데온", file, "주문.csv");
    expect([r.added, r.problems]).toEqual([3, [{ line: 5, reason: "상품명이 비어 있음" }]]);
    expect(await importOrders(s, "standard", "롯데온", csv(row("A1", "접시")), "주문.csv")).toMatchObject({ added: 0, same: 1 });
    expect(await importOrders(s, "standard", "SSG", csv(row("A1", "컵")), "주문.csv")).toMatchObject({ added: 1 });
    const os = await listOrders(s);
    expect(os.map((o) => o.temu_order_sn).sort()).toEqual(["A1", "A1-2", "A1-3", "A4"]);
    const a4 = os.find((o) => o.temu_order_sn === "A4")!;
    expect(a4.quantity).toBe(3);
    await linkOrderProduct(s, a4.id, pid); // 같은 판매처 같은 상품(A1 컵)도 같이 붙는다
    expect(await runAutoOrder(s, "standard")).toBe(2);
    await submitTracking(s, (await listOrders(s)).find((o) => o.id === a4.id)!.po_id!, "CJ대한통운", "601234567890");
    expect(await trackingExports(s)).toEqual([{ mall: "롯데온", fresh: 1 }]);
    const out = await trackingSheet(s, "롯데온");
    expect((await readTable(out.data, out.filename))[1].slice(0, 3)).toEqual(["A4", "CJ대한통운", "601234567890"]);
    expect((await listOrders(s)).find((o) => o.id === a4.id)!.po_status).toBe("pushed");
    expect((await trackingSheet(s, "롯데온")).count).toBe(1); // 다시 받기
    const led = await ledgerSheet(s, a4.supplier_id ?? (await withSeller(s, (tx) => tx`select id from suppliers`))[0].id, new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 7));
    expect((await readTable(led.data, "a.xlsx"))[1][0]).toBe("매입 28,000원");
  });

  it("스마트스토어: 저장된 키는 부르지 않고, 비밀번호 걸린 주문 엑셀을 읽어 일괄발송 양식으로 돌려준다", async () => {
    const { s, pid } = await seller("mm-smart@test.kr");
    await withSeller(s, (tx) => tx`insert into store_connections (seller_id, platform, creds_enc, test_mode) values (${s}, 'naver', ${encrypt(JSON.stringify({ clientId: "c", clientSecret: "x" }))}, false)`);
    const net = vi.fn(); vi.stubGlobal("fetch", net);
    expect(await syncOrders(s, "standard")).toBe(0);
    await expect(checkMarket("naver", { clientId: "c", clientSecret: "x" })).rejects.toThrow(/주문 엑셀/);

    const file = fs.readFileSync(new URL("./fixtures/sheets/smartstore-1234.xlsx", import.meta.url)); // 실제 파일의 칸 이름을 본떠 만든 것
    await expect(importOrders(s, "standard", "스마트스토어", file, "주문.xlsx")).rejects.toThrow(/비밀번호/);
    expect(await importOrders(s, "standard", "스마트스토어", file, "주문.xlsx", "1234")).toEqual({ added: 1, same: 0, problems: [] }); // 취소요청 줄은 뺀다
    const [o] = await listOrders(s);
    expect([o.temu_order_sn, o.quantity, +o.ship_by]).toEqual(["2026122811110001", 2, +new Date("2027-01-04T23:59:59+09:00")]);
    const later = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
    await delayOrder(s, o.id, later, Object.keys(DELAY_REASONS)[0]); // 다른 판매처처럼 날짜만 적는다
    await linkOrderProduct(s, o.id, pid);
    await runAutoOrder(s, "standard");
    await submitTracking(s, (await listOrders(s))[0].po_id!, "CJ대한통운", "601234567890");
    const out = await trackingSheet(s, "스마트스토어");
    expect((await readBook(out.data, out.filename)).sheets).toMatchObject([{ name: "발송처리", rows: [
      ["상품주문번호", "배송방법", "택배사", "송장번호"], ["2026122811110001", "택배,등기,소포", "CJ대한통운", "601234567890"]] }]);
    expect(net).not.toHaveBeenCalled();
  });

  it("나뉜 주소를 합치고 받는 분과 구매자를 섞지 않는다", () => {
    const { lines } = parseOrders([{ rows: [head.split(","), row("A1", "컵").split(",")] }]);
    expect(lines[0]).toMatchObject({ orderNo: "A1", name: "홍길동", phone: "01012345678", addr: "서울 중구 세종대로 1 2층", memo: "문 앞" });
    expect(() => parseOrders([{ rows: [["이름", "나이"], ["a", "1"]] }])).toThrow("칸을 못 찾았어요");
  });
});

describe("시간 맞춘 자동 발주", () => {
  const at = (s: string) => new Date(`${s}:00+09:00`);
  it("정한 시각 뒤 2시간 안에 한 번, 주말·공휴일은 쉰다", () => {
    expect(dueSlot(["09:00", "14:30"], true, null, at("2026-12-22T14:41"))).toEqual(at("2026-12-22T14:30"));
    expect(dueSlot(["14:30"], true, at("2026-12-22T14:41"), at("2026-12-22T14:50"))).toBeNull();
    expect(dueSlot(["14:30"], true, null, at("2026-12-22T14:29"))).toBeNull();
    expect(dueSlot(["14:30"], true, null, at("2026-12-22T17:00"))).toBeNull();
    expect(dueSlot(["14:30"], true, null, at("2026-12-25T14:30"))).toBeNull(); // 성탄절
    expect(dueSlot(["14:30"], true, null, at("2026-12-26T14:30"))).toBeNull(); // 토요일
    expect(dueSlot(["14:30"], false, null, at("2026-12-26T14:30"))).not.toBeNull();
    expect(kstDate("2026/12/21 9:00")).toEqual(kstDate("2026-12-21T09:00:00") ?? "읽어야 함");
  });

  it("믿고 맡긴 공급처에만 새 발주를 한 번 보내고, 메일이 실패하면 다시 보낸다", async () => {
    vi.stubEnv("SMTP_URL", "smtp://x");
    const { s, sup, pid } = await seller("mm-sched@test.kr", "pro", { connectType: "email", email: "a@test.kr" });
    mails.length = 0; // 가입 확인 메일은 빼고 센다
    await setSupplierMail(s, sup, "a@test.kr; b@test.kr", null);
    await saveAutomation(s, "pro", { auto_order: true, auto_pay: false, pay_per_order_limit_krw: 0, pay_daily_limit_krw: 0, order_times: ["14:30"] });
    await sql`update suppliers set trusted = true, last_scheduled_at = null where id = ${sup}`;
    const { insertOrder } = await import("@/lib/orders");
    await withSeller(s, (tx) => insertOrder(tx, s, "file", { parentOrderSn: "Z1", orderSn: "Z1", goodsId: null, skuId: null, goodsName: "컵", spec: "기본", quantity: 1, isTest: false, productId: pid, recipient: { name: "홍길동", phone: "01012345678", postCode: "", address: "서울 중구 1", memo: "문 앞" } }));
    expect(await runAutoOrder(s, "pro")).toBe(1);
    expect(mails).toHaveLength(0); // 시각을 정했으니 바로 안 나간다
    const now = at("2026-12-22T14:35");
    mailFails = true;
    expect(await sendScheduled(s, "pro", now)).toBe(0);
    mailFails = false;
    const [a, b] = await Promise.all([sendScheduled(s, "pro", now), sendScheduled(s, "pro", now)]);
    expect(a + b).toBe(1);
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: "a@test.kr, b@test.kr", replyTo: "mm-sched@test.kr" });
    expect((await readTable(mails[0].attachments[0].content, "a.xlsx"))[1]).toContain("문 앞");
    expect(await sendScheduled(s, "standard", now)).toBe(0);
  });
});
