import { afterAll, expect, it, vi } from "vitest";
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));

const { sql, withSeller } = await import("@/lib/db");
const { signUp } = await import("@/lib/auth");
const { createManual } = await import("@/lib/products");
const { createSupplier } = await import("@/lib/suppliers");
const { pickTrackingText } = await import("@/lib/order-sheet");
const O = await import("@/lib/orders");

afterAll(() => sql.end());

async function shop(email: string, names: Record<string, string>) {
  const s = await signUp(email, "pw-12345678", "가게");
  await sql`update sellers set plan = 'standard' where id = ${s}`;
  const sup = await createSupplier(s, { name: "공급", connectType: "link", email: null, memo: "" });
  const pid = await createManual(s, { title: "컵", priceKrw: 10000, costKrw: 4000, stock: 1, images: [], sourceText: "", supplierId: sup });
  const add = async (sn: string, name: string) => {
    await withSeller(s, (tx) => O.insertOrder(tx, s, "file", { parentOrderSn: sn, orderSn: sn, goodsId: null, skuId: null, goodsName: "컵", spec: "", quantity: 1, isTest: false, productId: pid,
      ref: { mall: "롯데온" }, recipient: { name, phone: "01012345678", postCode: "06236", address: "서울 강남구 테헤란로 1" } }));
    await O.runAutoOrder(s, "standard");
  };
  for (const [sn, name] of Object.entries(names)) await add(sn, name);
  return { s, row: async (sn: string) => (await O.listOrders(s)).find((o) => o.temu_order_sn === sn)! };
}

it("붙여 넣은 카톡 글을 넣되 이미 쓴 송장번호는 다른 주문에 안 붙인다", async () => {
  const a = await shop("text-a@x.test", { "TE-1": "홍길동", "TE-2": "김영희" });
  expect(await O.applyTrackingText(a.s, "CJ대한통운\n홍길동 1234-5678-9012")).toMatchObject({ done: 1, problems: [] });
  expect(await a.row("TE-1")).toMatchObject({ carrier: "CJ대한통운", tracking_number: "123456789012" });
  expect((await O.applyTrackingText(a.s, "김영희 CJ 123456789012")).problems[0].reason).toContain("이미 다른 주문");
  expect((await O.applyTrackingText(a.s, "김영희 123456789013")).problems[0].reason).toContain("택배사");
  expect(await O.applyTrackingText(a.s, "홍길동 CJ 123456789012")).toMatchObject({ done: 0, same: 1, problems: [] });
  expect((await a.row("TE-2")).po_status).toBe("sent");
});

const W = [{ orderNo: "20261228001", name: "홍길동" }, { orderNo: "20261228002", name: "김민" }, { orderNo: "20261228003", name: "한진수" }, { orderNo: "20261228004", name: "한진수" }];
const pick = (t: string, w = W) => pickTrackingText(t, w).map((l) => (l.bad ? "X" : `${l.orderNo.slice(-1)}:${l.carrier}:${l.tracking}`));
it("글에서 송장을 읽는 규칙: 하나로 딱 맞을 때만", () => {
  expect(pick("홍길동님 010-1234-5678 로젠 123-4567-8901")).toEqual(["1:로젠택배:12345678901"]);
  expect(pick("[홍길동] [오후 3:21] 김민 한진 123456789012")).toEqual(["2:한진택배:123456789012"]); // 보낸 사람 이름은 받는 분이 아니다
  expect(pick("홍길동\n우체국\n6012345678901\n김민\n6012345678902")).toEqual(["1:우체국택배:6012345678901", "2:우체국택배:6012345678902"]);
  expect(pick("20261228003 CJ123456789012")).toEqual(["3:CJ대한통운:123456789012"]);
  expect(pick("한진수 롯데 123456789012")).toEqual(["X"]); // 같은 이름 두 건
  expect(pick("김민수 CJ 123456789012")).toEqual(["X"]); // 다른 사람
  expect(pick("홍길동 CJ 123456789012 123456789013")).toEqual(["X"]);
  expect(pick("CJ 홍길동 123456789012\n김민 123456789012")).toEqual(["X", "X"]);
  expect(pick("홍길동 대신 보냈어요 123456789012")).toEqual(["1:null:123456789012"]);
  expect(pick("홍길동 010-1234-5678\n2026-12-28 출고")).toEqual([]);
  expect(pick("> 홍길동 CJ 123456789012")).toEqual([]);
  expect(pick("CJ 123456789012 보냈습니다", [W[0]])).toEqual(["1:CJ대한통운:123456789012"]);
});
