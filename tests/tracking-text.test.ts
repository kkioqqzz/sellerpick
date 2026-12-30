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
  return { s, add, row: async (sn: string) => (await O.listOrders(s)).find((o) => o.temu_order_sn === sn)! };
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
  expect(pick("홍길동\n우체국\n6012345678901\n김민\n6012345678902")).toEqual(["1:우체국택배:6012345678901", "2:null:6012345678902"]); // 한 사람에게 적은 택배사는 다음 사람에게 안 쓴다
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

it("틀린 송장이 들어갈 수 있는 글은 넣지 않는다", () => {
  expect(pick("김민수 CJ 123456789012", [W[0]])).toEqual(["X"]); // 기다리는 발주가 하나뿐이어도 다른 사람 이름이면 안 넣는다
  expect(pick("CJ로 내일 보낼게요\n사업자 123-45-67890\n국민은행 110-123-456789\n123-45-67890", [W[0]])).toEqual([]);
  expect(pick("CJ대한통운\n123456789012\n홍길동\n123456789013\n김민")).toEqual(["X", "X"]); // 번호를 먼저 적는 글
  expect(pick("홍길동 품절이에요\n이모씨\nCJ 123456789012")).toEqual(["X"]);
  expect(pick("홍길동\n이모씨 CJ 123456789012")).toEqual(["X"]);
  expect(pick("CJ대한통운\n홍길동 123456789012\n김민 천일택배 123456789013")).toEqual(["1:CJ대한통운:123456789012", "2:null:123456789013"]);
  expect(pick("홍길동 한진 123456789012\n김민 123456789013")).toEqual(["1:한진택배:123456789012", "2:null:123456789013"]);
  expect(pick("홍길동 123456789012\nCJ\n김민 123456789013\n한진")).toEqual(["1:null:123456789012", "2:null:123456789013"]);
});

it("지난 송장까지 쌓인 파일을 다시 받아도 같은 분의 새 주문에 옛 송장을 안 붙인다", async () => {
  const a = await shop("text-b@x.test", { "TF-1": "홍길동" });
  const file = (...nos: string[]) => O.applyTrackingFile(a.s, Buffer.from(`받는분,연락처,택배사,송장번호\n${nos.map((n) => `홍길동,010-1234-5678,CJ,${n}`).join("\n")}`), "a.csv");
  expect(await file("123456789012")).toMatchObject({ done: 1 });
  await sql`update purchase_orders set status = 'pushed' where seller_id = ${a.s}`;
  await a.add("TF-2", "홍길동");
  expect(await file("123456789012")).toMatchObject({ done: 0, same: 1, problems: [] });
  expect((await a.row("TF-2")).tracking_number).toBeNull();
  expect(await file("123456789012", "123456789013")).toMatchObject({ done: 1, same: 1, problems: [] });
  expect((await a.row("TF-2")).tracking_number).toBe("123456789013");
});
