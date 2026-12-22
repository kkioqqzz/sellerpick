import { afterAll, afterEach, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));
const { sql, withSeller } = await import("@/lib/db");
const { signUp } = await import("@/lib/auth");
const { decrypt } = await import("@/lib/crypto");
const { createManual } = await import("@/lib/products");
const { createSupplier, getSupplier } = await import("@/lib/suppliers");
const { approveOrders, insertOrder, listOrders, purchaseSheet } = await import("@/lib/orders");
const { connectMall, pullMallTracking, setMallOrderNo } = await import("@/lib/domeggook");

afterAll(() => sql.end());
afterEach(() => vi.unstubAllGlobals());

const views: Record<string, any> = {};
let alive = true;
function fake() {
  const modes: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const q = init.method === "GET" ? new URL(url).searchParams : (init.body as URLSearchParams);
    const mode = q.get("mode")!;
    modes.push(mode);
    const out = mode === "setLogin" ? (q.get("pw") === "right" ? { sId: "S1", id: "buyer", sIdRenewDate: 1 } : { errors: { message: "비밀번호 오류" } })
      : mode === "setLoginChk" ? (alive ? { sId: "S2", sIdRenewDate: 2 } : {})
      : { items: views[q.get("no")!] };
    return new Response(JSON.stringify({ domeggook: out }));
  });
  return modes;
}

async function setup(email: string, n: number) {
  const s = await signUp(email, "pw-12345678", "M");
  await sql`update sellers set plan = 'standard' where id = ${s}`;
  const sup = await createSupplier(s, { name: "도매꾹", connectType: "api", email: null, memo: "" });
  const productId = await createManual(s, { title: "컵", priceKrw: 9000, costKrw: 5000, stock: 5, images: [], sourceText: "", supplierId: sup });
  for (let i = 0; i < n; i++) await withSeller(s, (tx) => insertOrder(tx, s, "file", {
    parentOrderSn: `F${i}`, orderSn: `F${i}`, goodsId: null, skuId: null, productId, goodsName: "컵", spec: "", quantity: 1, isTest: false, ref: { mall: "기타" },
    recipient: { name: "김고객", phone: "01012345678", postCode: "06236", address: "서울" },
  }));
  await approveOrders(s, "standard", (await listOrders(s)).map((o) => o.id));
  const row = async (sn: string) => (await listOrders(s)).find((o) => o.temu_order_sn === sn)!;
  return { s, sup, row };
}

it("비밀번호는 저장하지 않고, 송장만 가져와 넣고, 2시간 안에는 다시 묻지 않는다", async () => {
  const modes = fake();
  const { s, sup, row } = await setup("dg1@test.kr", 4);
  await expect(connectMall(s, sup, { apiKey: "K", id: "buyer", pw: "wrong", ip: "1.1.1.1" })).rejects.toThrow("비밀번호 오류");
  await connectMall(s, sup, { apiKey: "K", id: "buyer", pw: "right", ip: "1.1.1.1" });
  expect(decrypt((await getSupplier(s, sup))!.mall_session_enc!)).not.toContain("right");

  await setMallOrderNo(s, (await row("F0")).po_id!, "1001");
  await expect(setMallOrderNo(s, (await row("F1")).po_id!, "1001")).rejects.toThrow("이미 다른 발주");
  await setMallOrderNo(s, (await row("F1")).po_id!, "1002");
  await setMallOrderNo(s, (await row("F2")).po_id!, "1003");
  expect((await purchaseSheet(s, sup, { onlyNew: true })).count).toBe(1); // 번호를 적은 발주는 발주서에 다시 안 담긴다

  views["1001"] = { status: "배송중", statusMode: "WAITOK", delivery: { companyName: "CJ대한통운", code: "601234567890" } };
  views["1002"] = [{ status: "배송준비중", statusMode: "WAITDELI", delivery: { companyName: "", code: "" } }];
  views["1003"] = { status: "판매취소", statusMode: "DENYSELL", delivery: {} };
  expect(await pullMallTracking(s)).toBe(1);
  expect(await row("F0")).toMatchObject({ po_status: "shipped", carrier: "CJ대한통운", tracking_number: "601234567890" });
  expect((await row("F1")).po_status).toBe("sent");
  expect((await getSupplier(s, sup))!.mall_error).toContain("1003 주문이 도매꾹에서 취소");

  const before = modes.length;
  expect(await pullMallTracking(s)).toBe(0);
  expect(modes.length).toBe(before);
});

it("세션이 끝나면 다시 연결하라고 알리고, 남의 발주에는 번호를 못 적는다", async () => {
  fake();
  const a = await setup("dg2@test.kr", 1), b = await setup("dg3@test.kr", 0);
  await connectMall(a.s, a.sup, { apiKey: "K", id: "buyer", pw: "right", ip: "1.1.1.1" });
  const po = (await a.row("F0")).po_id!;
  await expect(setMallOrderNo(b.s, po, "2001")).rejects.toThrow("송장을 기다리는");
  await setMallOrderNo(a.s, po, "2001");
  alive = false;
  expect(await pullMallTracking(a.s)).toBe(0);
  expect((await getSupplier(a.s, a.sup))!.mall_error).toContain("다시 연결");
});
