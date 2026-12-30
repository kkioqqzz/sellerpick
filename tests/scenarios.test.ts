import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import doc from "./fixtures/domeggook.json";

// 상황별 시험: 끊김, 동시 실행, 일부 취소, 늦은 재시도처럼 실제로 생기는 일을 판매처·도매몰 공식 문서의 응답 모양으로 재현한다.

const mails: any[] = [];
let mailFails = false;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));
vi.mock("@/lib/mailer", () => ({ sendMail: async (m: any) => { if (mailFails) throw new Error("smtp"); mails.push(m); return true; } }));

const { sql, withSeller } = await import("@/lib/db");
const { signUp } = await import("@/lib/auth");
const { encrypt } = await import("@/lib/crypto");
const { createFromUrl, createManual, getProduct } = await import("@/lib/products");
const { connectMall } = await import("@/lib/wholesale");
const { createSupplier } = await import("@/lib/suppliers");
const O = await import("@/lib/orders");
const { saveAutomation } = await import("@/lib/automation");
const { market } = await import("@/lib/markets");
const { digestLines } = await import("@/lib/digest");
const { domeggook, readItem } = await import("@/lib/domeggook");
const { krPhone } = await import("@/lib/market-base");
const { importOrders } = await import("@/lib/order-import");

afterAll(() => sql.end());
beforeEach(() => vi.stubEnv("SMTP_URL", "smtp://x"));
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); mails.length = 0; mailFails = false; });

const H = 36e5;
const recipient = { name: "홍길동", phone: "01012345678", postCode: "06236", address: "서울 강남구 테헤란로 1" };

async function shop(email: string, opts: { plan?: string; email?: string | null; auto?: boolean; platform?: string; creds?: object } = {}) {
  const s = await signUp(email, "pw-12345678", "S");
  await sql`update sellers set plan = ${opts.plan ?? "standard"} where id = ${s}`;
  const sup = await createSupplier(s, { name: "공급", connectType: opts.email ? "email" : "link", email: opts.email ?? null, memo: "" });
  const pid = await createManual(s, { title: "컵", priceKrw: 10000, costKrw: 4000, images: [], sourceText: "", supplierId: sup });
  if (opts.auto) {
    await saveAutomation(s, "pro", { auto_order: true, auto_pay: false, pay_per_order_limit_krw: 0, pay_daily_limit_krw: 0 });
    await sql`update suppliers set trusted = true where id = ${sup}`;
  }
  if (opts.platform) await withSeller(s, (tx) => tx`insert into store_connections (seller_id, platform, creds_enc, test_mode) values (${s}, ${opts.platform!}, ${encrypt(JSON.stringify(opts.creds))}, false)`);
  const add = (sn: string, extra: object = {}, platform = "file") => withSeller(s, (tx) => O.insertOrder(tx, s, platform as any, {
    parentOrderSn: sn, orderSn: sn, goodsId: null, skuId: null, goodsName: "컵", spec: "", quantity: 1, isTest: false, productId: pid, ref: { mall: "롯데온" }, recipient, ...extra }));
  const row = async (sn: string) => (await O.listOrders(s)).find((o) => o.temu_order_sn === sn)!;
  mails.length = 0;
  return { s, sup, pid, add, row };
}

/** 쿠팡 흉내. 문서대로 다 취소된 묶음을 조회하면 400 을 준다. */
function coupang(st: { boxes: any[]; returns?: any[]; gone?: Set<number>; down?: RegExp; invoice?: () => any }) {
  const calls: { m: string; url: string; body: any }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const u = new URL(url), body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ m: init.method!, url, body });
    const j = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
    if (st.down?.test(url)) return j({ code: "ERROR", message: "일시적인 오류" }, 500);
    if (u.pathname.endsWith("/returnRequests")) return j({ code: 200, data: u.searchParams.get("status") === "RU" ? st.returns ?? [] : [] });
    if (u.pathname.endsWith("/acknowledgement")) return j({ code: 200, data: { responseCode: 0 } });
    if (u.pathname.endsWith("/orders/invoices")) return j({ code: 200, data: { responseCode: 0, responseList: st.invoice?.() ?? body.orderSheetInvoiceApplyDtos.map((d: any) => ({ shipmentBoxId: d.shipmentBoxId, succeed: true, resultCode: "OK" })) } });
    if (u.pathname.endsWith("/ordersheets")) return j({ code: 200, data: u.searchParams.get("status") === "INSTRUCT" ? st.boxes.filter((b) => !st.gone?.has(b.shipmentBoxId)) : [], nextToken: "" });
    const id = Number(u.pathname.split("/").pop());
    if (st.gone?.has(id)) return j({ code: 400, message: "해당 주문이 취소 또는 반품되었습니다." }, 400);
    return j({ code: 200, data: st.boxes.find((b) => b.shipmentBoxId === id) });
  });
  return { calls, invoices: () => calls.filter((c) => c.url.endsWith("/orders/invoices")).map((c) => c.body.orderSheetInvoiceApplyDtos) };
}
const item = (v: number, extra = {}) => ({ vendorItemId: v, sellerProductId: 500 + v, sellerProductName: `상품${v}`, vendorItemName: "기본", shippingCount: 1, cancelCount: 0, holdCountForCancel: 0, canceled: false, salesPrice: { currencyCode: "KRW", units: 9900, nanos: 0 }, ...extra });
const box = (id: number, items: any[], extra = {}) => ({
  shipmentBoxId: id, orderId: id * 10, orderedAt: new Date(Date.now() - H).toISOString(), status: "INSTRUCT", splitShipping: false, ableSplitShipping: true, invoiceNumber: "",
  receiver: { name: "홍길동", safeNumber: "+82 502-1234-5678", addr1: "서울 중구 세종대로 1", addr2: "2층", postCode: "04500" }, orderItems: items, ...extra,
});
const CP = { platform: "coupang", creds: { vendorId: "A1", accessKey: "a", secretKey: "b" } };

describe("쿠팡", () => {
  it("테무: 상품을 한 번 이으면 같은 상품의 다음 주문부터 공급처를 스스로 찾는다", async () => {
    const { s, pid, add, row } = await shop("sc-temu-link@test.kr");
    const goods = { goodsId: "601099512345678", productId: null, ref: {} };
    await add("T1", goods, "temu");
    expect([(await row("T1")).product_id, (await row("T1")).status]).toEqual([null, "new"]); // 처음엔 공급처 미정으로 남아 보인다
    await O.linkOrderProduct(s, (await row("T1")).id, pid);
    await add("T2", goods, "temu");
    await O.runAutoOrder(s, "standard");
    expect([(await row("T1")).po_status, (await row("T2")).po_status, (await row("T2")).product_id]).toEqual(["sent", "sent", pid]);
  });

  it("한 주문이 통째로 취소돼도 다른 주문의 취소·수집은 계속되고, 상품을 이으면 저절로 발주된다", async () => {
    const { s, pid, row } = await shop("sc-cp1@test.kr", CP);
    const st = { boxes: [box(1, [item(1)]), box(2, [item(1)]), box(3, [item(1)])], gone: new Set<number>() };
    coupang(st);
    expect(await O.syncOrders(s, "standard")).toBe(3);
    expect((await O.orderInfo(s, (await row("1-1")).id))!.연락처).toBe("0502-1234-5678"); // 공급처가 읽을 수 있는 국내 번호
    st.gone = new Set([1, 3]); st.boxes.push(box(4, [item(1)]));
    expect(await O.syncOrders(s, "standard")).toBe(1);
    expect(await Promise.all(["1-1", "2-1", "3-1"].map(async (n) => (await row(n)).status))).toEqual(["canceled", "new", "canceled"]);
    await O.linkOrderProduct(s, (await row("2-1")).id, pid);
    expect((await row("4-1")).product_id).toBe(pid);
  });

  it("주문 목록이 막힌 동안에도 취소는 반영하고, 나으면 멈췄던 기간을 거슬러 가져온다", async () => {
    const { s, row } = await shop("sc-cp2@test.kr", CP);
    const st: Parameters<typeof coupang>[0] = { boxes: [box(1, [item(1)])] };
    const { calls } = coupang(st);
    await O.syncOrders(s, "standard");
    st.gone = new Set([1]); st.down = /ordersheets\?/;
    await expect(O.syncOrders(s, "standard")).rejects.toThrow("일시적인 오류");
    expect((await row("1-1")).status).toBe("canceled");
    await sql`update store_connections set last_sync_at = now() - interval '10 days' where seller_id = ${s}`;
    st.down = undefined; calls.length = 0;
    await O.syncOrders(s, "standard");
    const from = new URL(calls.find((c) => c.url.includes("ordersheets?"))!.url).searchParams.get("createdAtFrom")!;
    expect((Date.now() - +new Date(from.slice(0, 10))) / 864e5).toBeGreaterThan(10);
  });

  it("일부만 취소되면 수량과 금액을 줄이고, 이미 넘긴 발주면 공급처에 메일로 알린다", async () => {
    const { s, sup, pid, row } = await shop("sc-cp3@test.kr", { ...CP, email: "sup@test.kr" });
    const st = { boxes: [box(1, [item(1, { shippingCount: 3 })])], returns: [] as any[] };
    coupang(st);
    await O.syncOrders(s, "standard");
    await O.linkOrderProduct(s, (await row("1-1")).id, pid);
    await O.runAutoOrder(s, "standard");
    expect((await row("1-1")).cost_krw).toBe(12000);
    // 고객이 1개 취소를 요청: 정리될 때까지 발주서에 안 담는다
    st.returns = [{ receiptId: 1, returnItems: [{ shipmentBoxId: 1, vendorItemId: 1, purchaseCount: 3, cancelCount: 1 }] }];
    await O.syncOrders(s, "standard");
    expect(await row("1-1")).toMatchObject({ claim_kind: "cancel", claim_done_at: null });
    expect((await O.purchaseSheet(s, sup, { onlyNew: true })).count).toBe(0);
    st.returns = []; st.boxes = [box(1, [item(1, { shippingCount: 3, cancelCount: 1 })])];
    await O.syncOrders(s, "standard");
    expect(await row("1-1")).toMatchObject({ quantity: 2, cost_krw: 8000, claim_at: null });
    await O.mailSheet(s, sup);
    mails.length = 0;
    st.boxes = [box(1, [item(1, { shippingCount: 3, cancelCount: 2 })])];
    await O.syncOrders(s, "standard"); await O.syncOrders(s, "standard");
    expect((await row("1-1")).quantity).toBe(1);
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: "sup@test.kr", text: expect.stringContaining("2개에서 1개로") });
  });

  it("고객이 받는 곳을 바꾸면 고치고, 이미 넘긴 발주면 새 주소를 공급처 메일로만 알린다", async () => {
    const st = { boxes: [box(1, [item(11)])] };
    coupang(st);
    const { s, sup, pid, row } = await shop("move@test.kr", { ...CP, email: "sup@x.kr" });
    await O.syncOrders(s, "standard");
    const addr = async () => (await O.orderInfo(s, (await row("1-11")).id))!;
    st.boxes[0].receiver = { ...st.boxes[0].receiver, addr2: "9층" };
    await O.syncOrders(s, "standard");
    expect((await addr()).주소).toBe("서울 중구 세종대로 1 9층");
    expect(mails).toHaveLength(0); // 아직 아무 데도 안 넘겼다
    await O.linkOrderProduct(s, (await row("1-11")).id, pid);
    await O.syncOrders(s, "standard");
    await O.mailSheet(s, sup);
    mails.length = 0;
    st.boxes[0].receiver = { ...st.boxes[0].receiver, safeNumber: "+82 502-9999-0000" };
    await O.syncOrders(s, "standard");
    expect([mails.length, (await addr()).연락처]).toEqual([0, "0502-9999-0000"]); // 안심번호만 바뀌면 조용히
    st.boxes[0].receiver = { ...st.boxes[0].receiver, addr1: "부산 해운대구 우동 1" };
    await O.syncOrders(s, "standard");
    await O.syncOrders(s, "standard");
    expect(mails.map((m) => m.text)).toEqual([expect.stringContaining("부산 해운대구 우동 1 9층")]);
    mailFails = true;
    st.boxes[0].receiver = { ...st.boxes[0].receiver, addr2: "1층" };
    await O.syncOrders(s, "standard");
    const [a] = await O.listAlerts(s);
    expect(a.alert).toMatch(/받는 곳을 바꿨어요/);
    expect(a.alert).not.toContain("해운대"); // 고객 주소는 암호화하지 않은 칸에 남기지 않는다
    await O.submitTracking(s, (await row("1-11")).po_id!, "CJ대한통운", "123456789012");
    st.boxes[0].receiver = { ...st.boxes[0].receiver, addr2: "2층" };
    await O.syncOrders(s, "standard");
    expect((await addr()).주소).toContain("1층"); // 이미 보낸 주문은 그대로
  });
  it("환불 대기 중인 새 주문은 정리될 때까지 받지 않는다", async () => {
    const { s } = await shop("sc-cp4@test.kr", CP);
    const st = { boxes: [box(1, [item(1, { shippingCount: 2, holdCountForCancel: 1 })])] };
    coupang(st);
    expect(await O.syncOrders(s, "standard")).toBe(0);
    st.boxes = [box(1, [item(1, { shippingCount: 2, cancelCount: 1 })])];
    expect(await O.syncOrders(s, "standard")).toBe(1);
    expect((await O.listOrders(s))[0].quantity).toBe(1);
  });

  it("묶음배송: 같은 송장은 한 번에, 다른 송장은 나눠서 등록한다", async () => {
    const { s, sup, pid, row } = await shop("sc-cp5@test.kr", CP);
    const st = { boxes: [box(1, [item(1), item(2)]), box(2, [item(1), item(2)]), box(3, [item(1), item(2)], { ableSplitShipping: false })] };
    const m = coupang(st);
    await O.syncOrders(s, "standard");
    for (const sn of ["1-1", "1-2"]) await O.linkOrderProduct(s, (await row(sn)).id, pid);
    await O.runAutoOrder(s, "standard");
    expect((await O.purchaseSheet(s, sup)).count).toBe(6);
    const csv = Buffer.from("주문번호,택배사,송장번호\n1-1,CJ대한통운,600000000001\n1-2,CJ대한통운,600000000001\n");
    // 첫 상품을 올릴 때 짝까지 한 요청에 담기고, 둘째는 쿠팡에 이미 있는 송장이라 다시 보내지 않는다
    const orig = globalThis.fetch;
    vi.stubGlobal("fetch", async (u: string, i: RequestInit) => { const r = await orig(u, i); if (String(u).endsWith("/invoices")) st.boxes[0].invoiceNumber = "600000000001"; return r; });
    expect((await O.applyTrackingFile(s, csv, "송장.csv")).done).toBe(2);
    expect(m.invoices()).toHaveLength(1);
    expect(m.invoices()[0].map((d: any) => [d.vendorItemId, d.invoiceNumber, d.splitShipping])).toEqual([[1, "600000000001", false], [2, "600000000001", false]]);
    expect([(await row("1-1")).po_status, (await row("1-2")).po_status]).toEqual(["pushed", "pushed"]);

    vi.stubGlobal("fetch", orig);
    await O.submitTracking(s, (await row("2-1")).po_id!, "한진택배", "600000000002");
    const split = m.invoices().at(-1)!;
    expect(split.map((d: any) => [d.vendorItemId, d.invoiceNumber, d.splitShipping, d.preSplitShipped, !!d.estimatedShippingDate])).toEqual([[1, "600000000002", true, false, false], [2, "", true, false, true]]);
    st.boxes[1].splitShipping = true;
    await O.submitTracking(s, (await row("2-2")).po_id!, "한진택배", "600000000003");
    expect(m.invoices().at(-1)!.map((d: any) => [d.vendorItemId, d.invoiceNumber, d.preSplitShipped])).toEqual([[2, "600000000003", true]]);

    await O.submitTracking(s, (await row("3-1")).po_id!, "한진택배", "600000000004");
    expect((await row("3-1")).push_error).toContain("나눠 보낼 수 없는");
  });

  it("송장 등록이 실패하면 시간을 벌리며 스스로 다시 하고, 다섯 번까지만 한다", async () => {
    const { s, pid, row } = await shop("sc-cp6@test.kr", CP);
    let ok = false;
    const m = coupang({ boxes: [box(1, [item(1)])], invoice: () => [{ succeed: ok, resultCode: "INVALID_STATUS", resultMessage: "상태 오류" }] });
    await O.syncOrders(s, "standard");
    await O.linkOrderProduct(s, (await row("1-1")).id, pid);
    await O.runAutoOrder(s, "standard");
    await O.submitTracking(s, (await row("1-1")).po_id!, "CJ대한통운", "600000000001");
    await O.syncOrders(s, "standard");
    expect(m.invoices()).toHaveLength(1); // 10분이 안 지났다
    const later = () => sql`update purchase_orders set shipped_at = now() - interval '30 days' where seller_id = ${s}`;
    for (let i = 0; i < 7; i++) { await later(); await O.syncOrders(s, "standard"); }
    expect(m.invoices()).toHaveLength(6);
    expect((await row("1-1")).po_status).toBe("push_failed");
    ok = true;
    await O.submitTracking(s, (await row("1-1")).po_id!, "CJ대한통운", "600000000009"); // 송장을 고치면 처음부터
    expect((await row("1-1")).po_status).toBe("pushed");
  });

  it("주소가 아직 없는 주문은 발주하지 않고, 오래가면 알린다", async () => {
    const { s } = await shop("sc-cp7@test.kr", CP);
    const st = { boxes: [box(1, [item(1)], { orderedAt: new Date(Date.now() - 2 * H).toISOString(), receiver: { name: "홍길동" } })] };
    coupang(st);
    expect(await O.syncOrders(s, "standard")).toBe(0);
    expect((await digestLines(s)).join()).toContain("주소가 안 오는 주문이 1건");
    st.boxes = [box(1, [item(1)])];
    expect(await O.syncOrders(s, "standard")).toBe(1);
    expect(await digestLines(s)).not.toContainEqual(expect.stringContaining("문제가 있어요"));
  });
});

describe("발주서", () => {
  it("버튼·정기 실행이 겹쳐도 새 발주는 한 번만 나간다", async () => {
    const { s, sup, add } = await shop("sc-po1@test.kr", { email: "a@test.kr" });
    for (const n of ["P1", "P2", "P3"]) await add(n);
    await O.runAutoOrder(s, "standard");
    const r = await Promise.allSettled([O.mailSheet(s, sup), O.mailSheet(s, sup), O.mailSheet(s, sup)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(mails).toHaveLength(1);
    const sheets = await Promise.all([O.purchaseSheet(s, sup, { onlyNew: true }), O.purchaseSheet(s, sup, { onlyNew: true })]);
    expect(sheets.map((x) => x.count)).toEqual([0, 0]);
    await sql`update purchase_orders set sheet_sent_at = now() - interval '1 hour' where seller_id = ${s}`;
    expect(await O.mailSheet(s, sup)).toBe(3); // 일부러 다시 보내기는 된다
  });

  it("자동 발주: 메일이 실패하면 다음 실행 때 다시 보내고, 끊겨서 남은 주문도 이어 간다", async () => {
    const { s, add, row } = await shop("sc-po2@test.kr", { plan: "pro", email: "a@test.kr", auto: true });
    await add("Q1");
    mailFails = true;
    await O.syncOrders(s, "pro"); // 판매처 연결이 하나도 없어도 돈다
    expect([(await row("Q1")).po_status, mails.length]).toEqual(["sent", 0]);
    mailFails = false;
    await O.syncOrders(s, "pro"); await O.syncOrders(s, "pro");
    expect(mails).toHaveLength(1);
    await add("Q2"); mailFails = true;
    await O.syncOrders(s, "pro");
    await sql`update purchase_orders set sent_at = now() - interval '3 hours' where seller_id = ${s}`;
    mailFails = false;
    await O.syncOrders(s, "pro");
    expect(mails).toHaveLength(1); // 두 시간이 지나면 저절로 보내지 않고
    expect(await digestLines(s)).toContain("아직 공급처에 안 보낸 발주 1건"); // 알려 준다
  });

  it("넘긴 뒤 취소되면 공급처에 메일로, 메일이 안 되면 셀러에게 알린다", async () => {
    const a = await shop("sc-po3@test.kr", { email: "a@test.kr" });
    await a.add("R1"); await a.add("R2"); await a.add("R3");
    await O.runAutoOrder(a.s, "standard");
    await O.cancelOrder(a.s, (await a.row("R3")).id, "변심"); // 아직 안 넘긴 것은 조용히
    expect(mails).toHaveLength(0);
    await O.mailSheet(a.s, a.sup);
    mails.length = 0;
    await O.cancelOrder(a.s, (await a.row("R1")).id, "변심");
    await O.cancelOrder(a.s, (await a.row("R1")).id, "변심");
    expect(mails).toHaveLength(1);
    expect(mails[0].text).toContain("R1 컵: 취소된 주문이에요");
    mailFails = true;
    await O.cancelOrder(a.s, (await a.row("R2")).id, "변심");
    const [al] = await O.listAlerts(a.s);
    expect(al.alert).toContain("R2");
    expect((await digestLines(a.s))[0]).toContain("알려야 하는 발주 1건");
    await O.clearAlert(a.s, al.id);
    expect(await O.listAlerts(a.s)).toEqual([]);
  });
});

describe("송장 파일", () => {
  it("이상한 줄은 이유를 말해 주고 나머지는 넣는다", async () => {
    const { s, add } = await shop("sc-tr@test.kr");
    for (const n of ["T1", "T2", "T3", "T4"]) await add(n, n > "T2" ? { recipient: { ...recipient, name: "쌍둥이" } } : {});
    await O.runAutoOrder(s, "standard");
    const r = await O.applyTrackingFile(s, Buffer.from("\ufeff주문번호,택배사,송장번호\r\nT1,대한통운,6012-3456-7890\r\nT2,CJ,6.01235E+11\r\n없는번호,CJ,601234567891\r\nT3,모르는택배,601234567892\r\nT1,CJ,601234567890\r\nT1,CJ,609999999999\r\n,,\r\n"), "a.csv");
    expect([r.done, r.same]).toEqual([1, 1]);
    expect(r.problems.map((p) => p.orderNo)).toEqual(["T2", "없는번호", "T3", "T1"]);
    const byName = await O.applyTrackingFile(s, Buffer.from("받는분,연락처,택배사,송장번호\n쌍둥이,010-1234-5678,CJ,601234567899\n"), "b.csv");
    expect(byName.problems[0].reason).toContain("여러 건");
    for (const [buf, name] of [[Buffer.from(""), "빈.csv"], [Buffer.from("PK\u0003\u0004깨짐"), "깨진.xlsx"], [Buffer.from("그냥 글"), "글.txt"]] as const) await expect(O.applyTrackingFile(s, buf, name)).rejects.toThrow();
  });

  it("같은 주문 파일을 동시에 두 번 올려도 한 번만 들어간다", async () => {
    const { s } = await shop("sc-im@test.kr");
    const f = Buffer.from("주문번호,상품명,수량,수취인명,수취인연락처,우편번호,배송지\nX1,컵,1,홍길동,01012345678,04500,서울 중구 1\nX2,컵,2,홍길동,01012345678,04500,서울 중구 1\n");
    const r = await Promise.allSettled([importOrders(s, "standard", "롯데온", f, "a.csv"), importOrders(s, "standard", "롯데온", f, "a.csv")]);
    expect(r.reduce((n, x) => n + (x.status === "fulfilled" ? x.value.added : 0), 0)).toBe(2);
    expect(await O.listOrders(s)).toHaveLength(2);
  });
});

describe("판매처 응답", () => {
  it("네이버: 호출이 많다는 429 는 쉬었다 다시, 다시 보낸 송장이 이미 있으면 끝난 것으로", async () => {
    let n = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("oauth2")) return Response.json({ access_token: "t", expires_in: 10800 });
      if (url.includes("/query")) return n++ ? Response.json({ data: [{ productOrder: { productOrderId: "1", productOrderStatus: "DELIVERING" }, delivery: { trackingNumber: "600000000001" } }] })
        : Response.json({ code: "GW.RATE_LIMIT", message: "요청이 많아 서비스를 일시적으로 사용할 수 없습니다." }, { status: 429, headers: { "retry-after": "0.01" } });
      return Response.json({ data: { failProductOrderInfos: [{ code: "105306", message: "발송 처리할 수 없는 상태" }] } }); // 이미 발송된 주문
    });
    await market.ship({ platform: "naver", creds: { clientId: "sc", clientSecret: "$2a$04$abcdefghijklmnopqrstuu" } },
      { orderSn: "1", parentOrderSn: "1", ref: { productOrderId: "1" }, goodsId: null, skuId: null, quantity: 1, carrier: "CJ대한통운", trackingNumber: "600000000001", retry: true });
    expect(n).toBe(2);
  });

  it("토스쇼핑: 문서의 상태 이름을 취소·반품·교환으로 나눈다", async () => {
    const st = ["PREPARING_PRODUCT", "CANCELED_PAYMENT", "REQUESTED_RETURN", "COMPLETED_RETURN", "REQUESTED_EXCHANGE", "DELIVERING"];
    vi.stubGlobal("fetch", async (url: string) => Response.json(url.includes("oauth2") ? { access_token: "t", expires_in: 1000 }
      : { resultType: "SUCCESS", success: { results: st.map((orderProductStatus, i) => ({ orderProductId: i, orderProductStatus })) } }));
    const c = await market.claims({ platform: "toss", creds: { clientId: "sc", clientSecret: "x" } }, new Date());
    expect(c.map((x) => [x.orderSn, x.kind, x.state])).toEqual([["2", "return", "open"], ["3", "return", "done"], ["4", "exchange", "open"]]);
  });

  it("진짜 서버가 틀린 키에 준 답(12/22 받음)을 읽을 수 있는 말로 바꾼다", async () => {
    const real: [string, number, unknown, string][] = [
      ["coupang", 401, { code: "ERROR", message: "Specified key is not registered." }, "쿠팡 오류: Specified key is not registered. (판매처에서 연결 키와"],
      ["naver", 400, { code: "BadRequest", message: "client_id 항목이 유효하지 않습니다.", invalidInputs: [] }, "스마트스토어 인증 실패: client_id 항목이"],
      ["toss", 401, { error: "invalid_client" }, "토스쇼핑 인증 실패: invalid_client (판매처에서"],
      ["temu", 200, { success: false, errorCode: 4000000, errorMsg: "The application information query is abnormal" }, "테무 오류 4000000"],
      ["gmarket", 401, { status: { message: "Given access key is not found", status_code: 401 } }, "G마켓 오류: Given access key is not found (판매처에서"],
    ];
    for (const [platform, status, body, msg] of real) {
      vi.stubGlobal("fetch", async () => Response.json(body, { status }));
      await expect(market.fetchNew({ platform: platform as any, creds: { clientId: `bad-${platform}`, clientSecret: "$2a$04$abcdefghijklmnopqrstuu", vendorId: "A", accessKey: "x", secretKey: "x", masterId: "bad", sellerId: "x", appKey: "x", appSecret: "x", accessToken: "x" } }, new Date(Date.now() - H))).rejects.toThrow(msg);
    }
    vi.stubGlobal("fetch", async () => { throw new TypeError("fetch failed"); });
    await expect(market.fetchNew({ platform: "elevenst", creds: { apiKey: "x" } }, new Date(Date.now() - H))).rejects.toThrow("api.11st.co.kr에 연결하지 못했어요");
  });

  it("국제 표기 전화번호를 국내 번호로", () => {
    expect(["+82 10-1234-5678", "+82502-1234-5678", "82-050-1234-5678", "010-1234-5678", ""].map(krPhone)).toEqual(["010-1234-5678", "0502-1234-5678", "050-1234-5678", "010-1234-5678", ""]);
  });
});

describe("도매꾹: 공식 문서의 응답 그대로", () => {
  const c = { apiKey: "K", id: "b", market: "dome" as const, sId: "S", renew: 0 };
  const max = (goods: number, ship = 4000) => ({ goods, total: goods + ship }), many = max(9e9);
  const line = { code: "12345678", option: "", qty: 2, orderNo: "A1", shop: "몰", recipient: { ...recipient, address: "서울 강남구 테헤란로 123 4층" } };
  const serve = (itemExtra: any, order: any = { domeggook: { result: "SUCCESS", order: { orderNo: "OR77" } } }) => {
    const orders: URLSearchParams[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const q = init.method === "GET" ? new URL(url).searchParams : new URLSearchParams(init.body as any), mode = q.get("mode");
      if (mode === "setOrder") orders.push(q);
      return Response.json(mode === "getItemView" ? { domeggook: { ...doc.item.domeggook, ...itemExtra } } : mode === "getOrderView" ? (expect(q.get("no")).toBe("1234567"), doc.order) : order);
    });
    return orders;
  };
  it("상품값·배송비·재고를 읽고 한도가 맞을 때만 넣는다", async () => {
    const it0 = readItem(doc.item.domeggook, "dome");
    expect([it0.selling, it0.stock, it0.price(2), it0.ship(2), it0.min, it0.extra({ postCode: "63122", address: "제주" }), it0.extra({ postCode: "40207", address: "경북 울릉군 울릉읍 도동길 1" }), it0.extra(recipient)]).toEqual([true, 100, 3960, 4000, 2, 4000, 5000, 0]);
    const orders = serve({});
    expect(await domeggook.order(c, line, max(7920))).toBe("77");
    await expect(domeggook.order(c, { ...line, recipient: { ...line.recipient, postCode: "63122" } }, max(7920))).rejects.toThrow("한도"); // 제주 추가 배송비만큼 비싸다
    await expect(domeggook.order(c, { ...line, qty: 1 }, many)).rejects.toThrow("2개부터");
    await expect(domeggook.order(c, { ...line, qty: 101 }, many)).rejects.toThrow("재고가 100개");
    expect(orders).toHaveLength(1);
  });
  it("옵션 추가금·품절·숨김을 넣기 전에 안다", async () => {
    const orders = serve({ selectOpt: JSON.stringify(doc.selectOpt) });
    await expect(domeggook.order(c, line, many)).rejects.toThrow("옵션코드를 이어");
    await expect(domeggook.order(c, { ...line, option: "02_01" }, many)).rejects.toThrow("팔지 않아요");
    await expect(domeggook.order(c, { ...line, option: "09_09" }, many)).rejects.toThrow("팔지 않아요");
    await expect(domeggook.order(c, { ...line, option: "02_00" }, max(7920))).rejects.toThrow("공급가"); // 추가금 200원씩
    await expect(domeggook.order(c, { ...line, option: "01_01", qty: 60 }, many)).rejects.toThrow("옵션 재고가 50개");
    expect(orders).toHaveLength(0);
    expect(await domeggook.order(c, { ...line, option: "02_00" }, max(8320))).toBe("77");
  });
  it("옵션이 하나뿐인 상품은 그 옵션으로 넣는다", async () => {
    const orders = serve({ selectOpt: JSON.stringify({ type: "combination", data: { "03": doc.selectOpt.data["00_00"] } }) });
    await domeggook.order(c, line, many);
    expect(orders[0].get("item[12345678]")).toContain("||03|2||");
  });
  it("상품 링크: 페이지는 긁지 않고, 연결된 계정의 공식 API 로만 읽는다", async () => {
    const { s } = await shop("sc-dome@test.kr"), url = "https://www.domeggook.com/12345678?from=x";
    vi.stubGlobal("fetch", async () => { throw new Error("부르면 안 된다"); });
    await expect(createFromUrl(s, url)).rejects.toThrow("막고 있어요");
    const sup = await createSupplier(s, { name: "도매꾹", connectType: "api", email: null, memo: "" });
    let usable = "true";
    vi.stubGlobal("fetch", async (u: string, init: RequestInit) => {
      const mode = (init.method === "GET" ? new URL(u).searchParams : new URLSearchParams(init.body as any)).get("mode");
      return Response.json({ domeggook: mode === "getItemView" ? { ...doc.item.domeggook, desc: { license: { usable }, contents: { item: '<div><img src="https://example.com/images/sample_detail.jpg">맛있는 드레싱</div>' } } } : { sId: "S", id: "b", sIdRenewDate: 1 } });
    });
    await connectMall(s, sup, "domeggook", { apiKey: "K", id: "b", pw: "p", market: "dome", ip: "1.1.1.1" });
    expect(await getProduct(s, await createFromUrl(s, url))).toMatchObject({ title: "샐러드 드레싱 285g", cost_krw: 3960, price_krw: null, supplier_id: sup, supplier_code: "12345678", source_text: "맛있는 드레싱",
      images: ["https://example.com/images/sample_760.jpg", "https://example.com/images/sample_detail.jpg"] });
    usable = "false";
    expect((await getProduct(s, await createFromUrl(s, url)))!.images).toEqual([]);
  });
  it("송장을 읽고, 키 오류는 주문이 안 들어간 확실한 실패로 본다", async () => {
    serve({}, doc.keyError);
    expect(await domeggook.track(c, "OR1234567")).toEqual({ canceled: false, carrier: "한진택배", num: "1234" });
    await expect(domeggook.order(c, line, many)).rejects.toMatchObject({ message: expect.stringContaining("등록되지 않은 API KEY"), unsure: false });
  });
});
