import { afterAll, afterEach, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));
const { sql, withSeller } = await import("@/lib/db");
const { signUp } = await import("@/lib/auth");
const { decrypt } = await import("@/lib/crypto");
const { createManual, updateProduct } = await import("@/lib/products");
const { createSupplier, getSupplier } = await import("@/lib/suppliers");
const { approveOrders, cancelOrder, insertOrder, listClaims, listOrders, openPurchaseOrders, purchaseSheet } = await import("@/lib/orders");
const { checkMallItems, connectMall, placeMallOrders, releaseMallOrder, setMallOption, setMallOrderNo, syncMalls } = await import("@/lib/wholesale");
const { mobile, readItem, splitAddress, tier } = await import("@/lib/domeggook");

afterAll(() => sql.end());
afterEach(() => vi.unstubAllGlobals());
const conn = { apiKey: "K", id: "buyer", pw: "right", market: "supply", ip: "1.1.1.1" };

/** 도매꾹 흉내. order 로 주문 응답을, views 로 주문 상세를 바꾼다. */
function dome(o: { order?: (q: URLSearchParams) => any; views?: Record<string, any>; item?: any; alive?: () => boolean } = {}) {
  const calls: URLSearchParams[] = [];
  let no = 5000 + Math.floor(Math.random() * 1e6);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const q = init.method === "GET" ? new URL(url).searchParams : new URLSearchParams(init.body as URLSearchParams);
    calls.push(q);
    const mode = q.get("mode");
    const out = mode === "setLogin" ? (q.get("pw") === "right" ? { domeggook: { sId: "S1", id: "buyer", sIdRenewDate: 1 } } : { errors: { code: 10, dcode: "INCORRECT_LOGIN", dmessage: "로그인 실패" } })
      : mode === "setLoginChk" ? { domeggook: o.alive?.() === false ? {} : { sId: "S2", sIdRenewDate: 2 } }
      : mode === "getItemView" ? { domeggook: o.item ?? { basis: { status: "판매중" }, price: { supply: "1+5000|20+4500", dome: 4000 }, qty: { inventory: "10" }, deli: { pay: "선결제", supply: { type: "고정배송비", fee: 3000 } } } }
      : mode === "setOrder" ? (o.order?.(q) ?? { domeggook: { result: "SUCCESS", order: { orderNo: ++no } } })
      : { domeggook: { items: o.views?.[q.get("no")!] } };
    return new Response(JSON.stringify(out));
  });
  return { calls, orders: () => calls.filter((q) => q.get("mode") === "setOrder") };
}

async function setup(email: string, specs: string[], code = "57617732", plan = "standard") {
  const s = await signUp(email, "pw-12345678", "한빛몰");
  await sql`update sellers set plan = ${plan} where id = ${s}`;
  const sup = await createSupplier(s, { name: "도매몰", connectType: "api", email: null, memo: "" });
  const productId = await createManual(s, { title: "컵", priceKrw: 9000, costKrw: 5000, stock: 5, images: [], sourceText: "", supplierId: sup, supplierCode: code });
  for (const [i, spec] of specs.entries()) await withSeller(s, (tx) => insertOrder(tx, s, "file", {
    parentOrderSn: `F${i}`, orderSn: `F${i}`, goodsId: null, skuId: null, productId, goodsName: "컵", spec, quantity: 2, isTest: false, ref: { mall: "기타" },
    recipient: { name: "김|고객", phone: "01012345678", postCode: "06236", address: "서울 강남구 테헤란로 123 4층", memo: "문 앞" },
  }));
  await approveOrders(s, "standard", (await listOrders(s)).map((o) => o.id));
  const row = async (sn: string) => (await listOrders(s)).find((o) => o.temu_order_sn === sn)!;
  const po = async (sn: string) => (await openPurchaseOrders(s, sup)).find((o) => o.temu_order_sn === sn)!;
  return { s, sup, row, po };
}

it("도매매에 가이드 모양대로 한 번만 넣고, 옵션은 이어 준 뒤에 넣는다", async () => {
  const m = dome();
  const { s, sup, row, po } = await setup("w1@test.kr", ["", "블랙"]);
  await expect(connectMall(s, sup, "domeggook", { ...conn, pw: "wrong" })).rejects.toThrow("로그인 실패");
  await connectMall(s, sup, "domeggook", conn);
  expect(decrypt((await getSupplier(s, sup))!.mall_session_enc!)).not.toContain("right"); // 비밀번호는 저장하지 않는다

  const [a, b] = await Promise.all([placeMallOrders(s, sup), placeMallOrders(s, sup)]); // 동시에 눌러도 한 번
  expect(a.placed + b.placed).toBe(1);
  expect(m.orders()).toHaveLength(1);
  const q = m.orders()[0];
  expect(q.get("item[57617732]")).toBe("supply||P||00|2||F0||문 앞");
  expect(q.get("deliinfo")).toBe("김 고객||06236|서울 강남구 테헤란로 123|4층|010-1234-5678||한빛몰");
  expect((await po("F1")).mall_note).toContain("블랙");

  await setMallOption(s, (await row("F1")).po_id!, "01_03");
  expect((await placeMallOrders(s, sup)).placed).toBe(1);
  expect(m.orders()[1].get("item[57617732]")).toContain("||01_03|2||");
  expect((await getSupplier(s, sup))!.unpaid_krw).toBe(0);
  expect((await purchaseSheet(s, sup, { onlyNew: true })).count).toBe(0); // 넣은 건 발주서에 다시 안 담긴다

  await cancelOrder(s, (await row("F0")).id, "고객 변심"); // 이미 결제한 주문이 취소되면 돌려받을 돈으로 남는다
  expect(await listClaims(s, sup)).toMatchObject([{ amount_krw: 10000 }]);
});

it("확실한 실패는 되돌리고, 들어갔는지 모르는 실패는 다시 보내지 않는다", async () => {
  let mode = "stock";
  const m = dome({ order: (q) => {
    if (mode === "stock") return { errors: { dcode: "SOLD_OUT_ERROR", dmessage: "재고 부족" } };
    if (mode === "who" && q.get("item[57617732]")!.includes("||P||")) return { errors: { dcode: "DELIVERY_WHO_ERROR", dmessage: "배송옵션 오류" } };
    if (mode === "timeout") throw new Error("timeout");
    return undefined;
  } });
  const { s, sup, po } = await setup("w2@test.kr", ["", ""]);
  await connectMall(s, sup, "domeggook", conn);
  expect((await placeMallOrders(s, sup)).problems).toHaveLength(2);
  expect(await po("F0")).toMatchObject({ mall_sending_at: null, sheet_sent_at: null });

  mode = "timeout";
  await placeMallOrders(s, sup);
  expect((await po("F0")).mall_note).toContain("확인해 주세요");
  const n = m.orders().length;
  expect((await placeMallOrders(s, sup)).placed).toBe(0);
  expect(m.orders()).toHaveLength(n);

  mode = "who"; // 선결제가 아닌 상품은 무료배송으로
  await releaseMallOrder(s, (await po("F0")).id); // 방금 보낸 건 아직 안 풀린다
  expect((await placeMallOrders(s, sup)).placed).toBe(0);
  await sql`update purchase_orders set mall_sending_at = now() - interval '5 minutes' where seller_id = ${s}`;
  await releaseMallOrder(s, (await po("F0")).id);
  expect((await placeMallOrders(s, sup)).placed).toBe(1);
  expect(m.orders().at(-1)!.get("item[57617732]")).toContain("||S||");
});

it("송장을 가져와 넣고, 2시간 안에는 다시 묻지 않고, 세션이 끝나면 알린다", async () => {
  let alive = true;
  const m = dome({ alive: () => alive, views: {
    "1001": { status: "배송중", statusMode: "WAITOK", delivery: { companyName: "CJ대한통운", code: "601234567890" } },
    "1002": [{ status: "배송준비중", statusMode: "WAITDELI", delivery: { companyName: "", code: "" } }],
    "1003": { status: "판매취소", statusMode: "DENYSELL", delivery: {} },
  } });
  const { s, sup, row, po } = await setup("w3@test.kr", ["", "", ""]);
  const other = await setup("w4@test.kr", []);
  await connectMall(s, sup, "domeggook", conn);
  const id = (await row("F0")).po_id!;
  await expect(setMallOrderNo(other.s, id, "1001")).rejects.toThrow("송장을 기다리는");
  await setMallOrderNo(s, id, "1001");
  await expect(setMallOrderNo(s, (await row("F1")).po_id!, "1001")).rejects.toThrow("이미 다른 발주");
  await setMallOrderNo(s, (await row("F1")).po_id!, "1002");
  await setMallOrderNo(s, (await row("F2")).po_id!, "1003");
  await syncMalls(s, "standard");
  expect(await row("F0")).toMatchObject({ po_status: "shipped", carrier: "CJ대한통운", tracking_number: "601234567890" });
  expect((await po("F1")).mall_note).toBeNull();
  expect((await po("F2")).mall_note).toContain("취소된 주문");
  const n = m.calls.length;
  await syncMalls(s, "standard");
  expect(m.calls).toHaveLength(n);

  alive = false;
  await sql`update purchase_orders set mall_checked_at = now() - interval '3 hours' where seller_id = ${s}`;
  await syncMalls(s, "standard");
  expect((await getSupplier(s, sup))!.mall_error).toContain("다시 연결");
});

it("오너클랜: 자동 주문은 믿고 맡긴 곳만, 상품값이 오르면 멈춘다", async () => {
  let amount = 12000;
  const created: any[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith("https://auth.ownerclan.com")) return new Response("aaa.bbb.ccc");
    const b = JSON.parse(init.body as string);
    if (b.query.includes("simulateCreateOrder")) return new Response(JSON.stringify({ data: { simulateCreateOrder: [{ itemAmounts: [{ amount, itemKey: "W1" }], shippingAmount: 3000, extraShippingFeeExists: false }] } }));
    created.push(b.variables);
    return new Response(JSON.stringify({ data: { createOrder: [{ key: "2026122200000000001A" }] } }));
  });
  const { s, sup, row, po } = await setup("w5@test.kr", ["화이트/L"], "W1", "pro");
  await connectMall(s, sup, "ownerclan", conn);
  await setMallOption(s, (await row("F0")).po_id!, "화이트 / L");
  await sql`insert into automation_settings (seller_id, auto_order, auto_pay, pay_per_order_limit_krw, pay_daily_limit_krw) values (${s}, true, false, 100000, 500000)`;
  await syncMalls(s, "pro");
  expect(created).toHaveLength(0); // 아직 믿고 맡기지 않음
  await sql`update suppliers set trusted = true where id = ${sup}`;
  await syncMalls(s, "pro");
  expect(created).toHaveLength(0);
  expect((await po("F0")).mall_note).toContain("공급가보다 비싸요");

  amount = 10000;
  await syncMalls(s, "pro"); // 한 번 막힌 주문은 자동으로 다시 두드리지 않는다
  expect(created).toHaveLength(0);
  expect((await placeMallOrders(s, sup)).placed).toBe(1);
  expect(created[0].input.products).toEqual([{ quantity: 2, itemKey: "W1", optionAttributes: ["화이트", "L"] }]);
  expect(created[0].sim).toHaveLength(1); // 예상 금액과 다르면 오너클랜이 주문을 거절한다
  expect((await po("F0")).mall_order_no).toBe("2026122200000000001A");
});

it("주소와 휴대전화를 도매꾹 모양으로 바꾼다", () => {
  expect(splitAddress("경기 성남시 분당구 판교역로 166-1, 101동 1502호")).toEqual(["경기 성남시 분당구 판교역로 166-1", "101동 1502호"]);
  expect(splitAddress("서울 영등포구 국제금융로6길 30")).toEqual(["서울 영등포구 국제금융로6길 30", "-"]);
  expect(splitAddress("제주 제주시 연동 123-4 2층")).toEqual(["제주 제주시 연동 123-4", "2층"]);
  expect(splitAddress("어딘가 모르는 주소")).toEqual(["어딘가 모르는 주소", "-"]);
  expect(mobile("0502-1234-5678")).toBe("0502-1234-5678");
  expect(() => mobile("02-123-4567")).toThrow("휴대전화");
});

it("도매꾹: 팔지 않거나 값이 오른 상품은 직접 눌러도 사지 않고, 상품 화면에 알린다", async () => {
  const item: any = { basis: { status: "판매중" }, price: { supply: 5500 }, qty: { inventory: 3 }, deli: { pay: "무료배송" } };
  const m = dome({ item });
  const { s, sup, po } = await setup("w9@test.kr", [""]);
  await connectMall(s, sup, "domeggook", conn);
  expect((await placeMallOrders(s, sup)).problems[0]).toContain("11,000원으로 저장한 공급가보다 비싸요");
  const alert = async () => {
    await sql`update products set mall_checked_at = null where seller_id = ${s}`;
    await checkMallItems(s, sup);
    return (await sql`select mall_alert from products where seller_id = ${s}`)[0].mall_alert;
  };
  expect(await alert()).toContain("5,000원에서 5,500원으로");
  item.qty.inventory = 0;
  expect(await alert()).toContain("품절");
  item.basis.status = "판매종료";
  expect((await placeMallOrders(s, sup)).problems[0]).toContain("팔지 않는");
  expect(m.orders()).toHaveLength(0);

  // 공급가를 고치면 기다리던 발주도 새 값으로 맞춰져 바로 나간다
  Object.assign(item, { basis: { status: "판매중" }, qty: { inventory: 3 } });
  const [p] = await sql`select id from products where seller_id = ${s}`;
  await updateProduct(s, p.id, { title: "컵", priceKrw: 9000, costKrw: 5500, stock: 5, images: [], sourceText: "", supplierId: sup });
  expect((await po("F0")).cost_krw).toBe(11000);
  expect((await placeMallOrders(s, sup)).placed).toBe(1);
  expect(await alert()).toBeNull();
});

it("도매꾹 상품값과 배송비 표를 읽는다", () => {
  expect([1, 19, 20, 60].map((q) => tier("1+3800|20+3500|50+3300", q))).toEqual([3800, 3800, 3500, 3300]);
  expect(tier(3800, 5)).toBe(3800);
  expect(tier(undefined, 1)).toBeNull();
  const deli = (d: any) => readItem({ basis: { status: "판매중" }, price: { dome: 1 }, deli: { dome: d } }, "dome").ship(60);
  expect(deli({ type: "고정배송비", fee: 2500 })).toBe(2500);
  expect(deli({ type: "수량별차등", tbl: "1+2500|20+2350" })).toBe(2350);
  expect(deli({ type: "수량별비례", tbl: "50+2500|100+2000" })).toBe(5000);
});
