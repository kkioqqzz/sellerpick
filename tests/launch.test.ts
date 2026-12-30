import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));
const mails: { to: string; subject: string; text: string }[] = [];
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: async (m: any) => { mails.push(m); } }) } }));

const { sql, withSeller } = await import("@/lib/db");
const { signUp, checkSignupLimit } = await import("@/lib/auth");
const { encrypt } = await import("@/lib/crypto");
const { createManual } = await import("@/lib/products");
const { createSupplier, setShipFee, getSupplier } = await import("@/lib/suppliers");
const O = await import("@/lib/orders");
const { requestBilling, confirmRequest, openRequest } = await import("@/lib/billing");
const { adminSetPlan } = await import("@/lib/admin");
const { balance } = await import("@/lib/credits");
const { verifyEmail } = await import("@/lib/ops");
const { sendDigest } = await import("@/lib/digest");
const { settleRows, sum } = await import("@/lib/settlement");

afterAll(() => sql.end());
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); mails.length = 0; });
const DAY = 864e5;
const recipient = { name: "홍길동", phone: "01012345678", postCode: "06236", address: "서울 강남구 테헤란로 1" };

async function shop(email: string) {
  const s = await signUp(email, "pw-12345678", "L");
  await sql`update sellers set plan = 'standard' where id = ${s}`;
  const sup = await createSupplier(s, { name: "공급", connectType: "link", email: null, memo: "" });
  const pid = await createManual(s, { title: "컵", priceKrw: 10000, costKrw: 4000, stock: 1, images: [], sourceText: "", supplierId: sup });
  const add = (parent: string, sn: string, extra: object = {}) => withSeller(s, (tx) => O.insertOrder(tx, s, "file", {
    parentOrderSn: parent, orderSn: sn, goodsId: null, skuId: null, goodsName: "컵", spec: "", quantity: 1, isTest: false, productId: pid, ref: { mall: "롯데온" }, recipient, ...extra }));
  const row = async (sn: string) => (await O.listOrders(s)).find((o) => o.temu_order_sn === sn)!;
  return { s, sup, pid, add, row };
}

describe("입금 신청", () => {
  it("신청한 금액으로 한 번만 켜지고, 새로 신청하면 앞 신청은 없어진다", async () => {
    const s = await signUp("l-bill@test.kr", "pw-12345678", "B");
    await expect(requestBilling(s, { kind: "credit", credits: 100 }, "홍길동")).rejects.toThrow("계좌를 준비");
    vi.stubEnv("BANK_ACCOUNT", "은행 1-2-3");
    await expect(requestBilling(s, { kind: "credit", credits: 7 }, "홍길동")).rejects.toThrow("골라");
    await requestBilling(s, { kind: "credit", credits: 300 }, "홍길동");
    const old = (await openRequest(s))!;
    await requestBilling(s, { kind: "plan", plan: "standard", months: 3 }, "홍길동");
    await expect(confirmRequest(old.id)).rejects.toThrow("이미 처리");
    const r = (await openRequest(s))!;
    expect(r.amount_krw).toBe(117_000);
    const done = await Promise.allSettled([confirmRequest(r.id), confirmRequest(r.id)]);
    expect(done.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await sql`select amount_krw, kind from payments where seller_id = ${s}`)).toEqual([expect.objectContaining({ amount_krw: 117_000, kind: "plan" })]);
    const [a] = await sql`select plan, plan_until from sellers where id = ${s}`;
    expect(a.plan).toBe("standard");
    expect((a.plan_until - Date.now()) / DAY).toBeGreaterThan(85);
    const before = await withSeller(s, (tx) => balance(tx, s));
    await requestBilling(s, { kind: "credit", credits: 100 }, "홍길동");
    await confirmRequest((await openRequest(s))!.id);
    expect(await withSeller(s, (tx) => balance(tx, s))).toBe(before + 100);
  });

  it("요금제를 올리면 남은 기간을 가격만큼 바꿔 얹는다", async () => {
    const s = await signUp("l-up@test.kr", "pw-12345678", "U");
    await sql`update sellers set plan = 'standard', plan_until = now() + interval '20 days' where id = ${s}`;
    await adminSetPlan(s, "pro", 1);
    const [a] = await sql`select extract(epoch from plan_until - (now() + interval '1 month')) / 86400 as extra from sellers where id = ${s}`;
    expect(Number(a.extra)).toBeCloseTo((20 * 39) / 79, 1);
  });
});

it("이메일은 메일의 링크로만 확인되고, 같은 IP 가입은 하루 10번까지", async () => {
  vi.stubEnv("SMTP_URL", "smtp://x");
  const s = await signUp("l-mail@test.kr", "pw-12345678", "M");
  const ok = async () => !!(await sql`select email_verified_at from sellers where id = ${s}`)[0].email_verified_at;
  expect(await ok()).toBe(false);
  expect(await verifyEmail("엉뚱한 글")).toBe(false);
  expect(await verifyEmail(decodeURIComponent(/token=(\S+)/.exec(mails[0].text)![1]))).toBe(true);
  expect(await ok()).toBe(true);
  for (let i = 0; i < 10; i++) await checkSignupLimit("9.9.9.9");
  await expect(checkSignupLimit("9.9.9.9")).rejects.toThrow("내일");
});

describe("배송비", () => {
  it("한 고객 주문에 한 번만 붙고, 배송비를 든 발주가 취소되면 남은 발주로 옮긴다", async () => {
    const { s, sup, add, row } = await shop("l-ship@test.kr");
    await setShipFee(s, sup, 3000);
    await add("A", "A"); await add("A", "A-2"); await add("B", "B");
    await O.runAutoOrder(s, "standard");
    const cost = async () => [(await row("A")).cost_krw, (await row("A-2")).cost_krw, (await row("B")).cost_krw];
    expect((await cost()).slice(0, 2).sort()).toEqual([4000, 7000]);
    expect((await cost())[2]).toBe(7000);
    const payer = (await row("A")).cost_krw === 7000 ? "A" : "A-2", other = payer === "A" ? "A-2" : "A";
    await O.cancelOrder(s, (await row(payer)).id, "변심");
    expect((await row(other)).cost_krw).toBe(7000);
    expect((await O.purchaseSheet(s, sup)).count).toBe(2);
  });
});

describe("반품·교환과 정산", () => {
  it("취소 요청이 열린 주문은 발주서에 안 담기고, 반품이 끝나면 매출에서 빠지고 돌려받을 돈이 남는다", async () => {
    const { s, sup, add, row } = await shop("l-claim@test.kr");
    await add("C1", "C1", { saleKrw: 12000, feeKrw: 1000 }); await add("C2", "C2");
    await O.runAutoOrder(s, "standard");
    await O.openClaim(s, (await row("C1")).id, "cancel", "고객 변심");
    expect((await O.purchaseSheet(s, sup, { onlyNew: true })).count).toBe(1);
    await O.dropClaim(s, (await row("C1")).id);
    expect((await O.purchaseSheet(s, sup, { onlyNew: true })).count).toBe(1);

    const totals = async () => sum(await settleRows(s, "2020-01-01", "2100-01-01"), { 롯데온: 10 });
    expect(await totals()).toMatchObject({ orders: 2, sale: 22000, fee: 2000, cost: 8000, profit: 12000, guessed: 1, unknown: 0 });
    for (const sn of ["C1", "C2"]) await O.submitTracking(s, (await row(sn)).po_id!, "CJ대한통운", "601234567890");
    await O.openClaim(s, (await row("C1")).id, "return", "");
    await expect(O.finishClaim(s, (await row("C1")).id, 9999)).rejects.toThrow("많이");
    expect((await row("C1")).claim_done_at).toBeNull();
    await O.finishClaim(s, (await row("C1")).id, 3000);
    expect((await getSupplier(s, sup))!.claims_krw).toBe(3000);
    expect(await totals()).toMatchObject({ sale: 10000, fee: 1000, cost: 5000, profit: 4000 });
  });

  it("스마트스토어: 요청을 가져와 표시하고, 철회되면 지우고, 발송지연을 보낸다", async () => {
    vi.stubEnv("NAVER_API_APPROVED", "1"); // 승인 뒤 켰을 때
    const { s, pid, row } = await shop("l-naver@test.kr");
    await withSeller(s, (tx) => tx`insert into store_connections (seller_id, platform, creds_enc, test_mode)
      values (${s}, 'naver', ${encrypt(JSON.stringify({ clientId: "id-l", clientSecret: "$2a$04$abcdefghijklmnopqrstuu" }))}, false)`);
    await withSeller(s, (tx) => O.insertOrder(tx, s, "naver", { parentOrderSn: "N", orderSn: "N1", goodsId: null, skuId: null, goodsName: "컵", spec: "", quantity: 1, isTest: false, productId: pid, ref: { productOrderId: "N1" }, recipient }));
    let status = "CANCEL_REQUEST";
    const posts: { url: string; body: any }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      if (init.method === "POST" && url.endsWith("/delay")) posts.push({ url, body: JSON.parse(String(init.body)) });
      const data = url.includes("oauth2") ? { access_token: "t", expires_in: 10800 }
        : url.includes("last-changed") ? { data: { lastChangeStatuses: [{ productOrderId: "N1", productOrderStatus: "PAYED_X", claimType: "CANCEL", claimStatus: status }] } } : { data: [] };
      return new Response(JSON.stringify(data));
    });
    await O.syncOrders(s, "standard");
    expect(await row("N1")).toMatchObject({ claim_kind: "cancel", claim_done_at: null });
    expect(await O.runAutoOrder(s, "standard")).toBe(0); // 요청이 열린 동안 발주하지 않는다
    status = "CANCEL_REJECT";
    await O.syncOrders(s, "standard");
    expect((await row("N1")).claim_at).toBeNull();
    const day = new Date(Date.now() + 5 * DAY).toISOString().slice(0, 10);
    await O.delayOrder(s, (await row("N1")).id, day, "PRODUCT_PREPARE");
    expect(posts[0].url).toContain("/product-orders/N1/delay");
    expect(posts[0].body).toMatchObject({ dispatchDueDate: `${day}T23:59:59.000+09:00`, delayedDispatchReason: "PRODUCT_PREPARE" });
    expect(O.shipUrgency(await row("N1"))).toBeNull();
    await expect(O.delayOrder(s, (await row("N1")).id, "2020-01-01", "ETC")).rejects.toThrow("날짜");
  });
});

it("알림 메일은 할 일이 있을 때 아침에 한 번", async () => {
  const { s, add } = await shop("l-dig@test.kr");
  vi.stubEnv("SMTP_URL", "smtp://x");
  const nine = new Date("2026-12-22T09:05:00+09:00");
  expect(await sendDigest(s, nine)).toBe(false);
  await add("D", "D", { orderedAt: new Date(Date.now() - 5 * DAY) });
  expect(await sendDigest(s, new Date("2026-12-22T15:00:00+09:00"))).toBe(false);
  const r = await Promise.all([sendDigest(s, nine), sendDigest(s, nine)]);
  expect(r.filter(Boolean)).toHaveLength(1);
  expect(mails[0].text).toContain("발송 기한이 지난 주문 1건");
});

it("끝나지 않은 주문은 오래돼도 목록에 남는다", async () => {
  const { s, add, row } = await shop("l-old@test.kr");
  await add("OLD", "OLD", { orderedAt: new Date(Date.now() - 60 * DAY) });
  await sql`insert into orders (seller_id, platform, temu_parent_order_sn, temu_order_sn, goods_name, quantity, recipient_enc, recipient_masked, status)
    select ${s}, 'file', 'x' || i, 'x' || i, '컵', 1, '', '', 'manual' from generate_series(1, 310) i`;
  expect(await row("OLD")).toBeTruthy();
});
