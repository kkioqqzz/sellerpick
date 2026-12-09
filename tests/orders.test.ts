import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));

const { sql, withSeller } = await import("@/lib/db");
const { signUp } = await import("@/lib/auth");
const { createManual, getProduct } = await import("@/lib/products");
const { createSupplier, supplierByToken, listSuppliers, linkUrl } = await import("@/lib/suppliers");
const { approveOrders, createTestOrder, listOrders, markPaid, purchaseSheet, submitTracking } = await import("@/lib/orders");
const { maskName, maskPhone } = await import("@/lib/mask");

const base = { priceKrw: 12900, costKrw: 7000, stock: 5, images: [], sourceText: "" };
afterAll(() => sql.end());

async function sellerWithOrder(email: string) {
  const s = await signUp(email, "pw-12345678", "셀러");
  const sup = await createSupplier(s, { name: "한빛상사", connectType: "link", email: null, memo: "" });
  await createManual(s, { ...base, title: "텀블러", supplierId: sup });
  await createTestOrder(s);
  const [o] = await listOrders(s);
  return { s, sup, o };
}

describe("공급사", () => {
  it("다른 셀러의 공급사는 내 상품에 붙지 않는다", async () => {
    const a = await signUp("sa@test.kr", "pw-12345678", "A");
    const b = await signUp("sb@test.kr", "pw-12345678", "B");
    const supA = await createSupplier(a, { name: "A공급", connectType: "link", email: null, memo: "" });
    const pid = await createManual(b, { ...base, title: "x", supplierId: supA });
    expect((await getProduct(b, pid))!.supplier_id).toBeNull();
    expect(await listSuppliers(b)).toHaveLength(0);
  });

  it("전용 링크 토큰으로만 찾을 수 있다", async () => {
    const s = await signUp("sl@test.kr", "pw-12345678", "L");
    await createSupplier(s, { name: "링크공급", connectType: "link", email: null, memo: "" });
    const [sup] = await listSuppliers(s);
    const token = linkUrl(sup)!.split("/s/")[1];
    expect((await supplierByToken(token))?.name).toBe("링크공급");
    expect(await supplierByToken("x".repeat(32))).toBeNull();
  });
});

describe("발주", () => {
  it("무료 요금제는 발주할 수 없다", async () => {
    const { s, o } = await sellerWithOrder("free@test.kr");
    await expect(approveOrders(s, "free", [o.id])).rejects.toThrow(/스탠다드/);
  });

  it("같은 주문을 여러 번 승인해도 발주는 한 번", async () => {
    const { s, o } = await sellerWithOrder("dup@test.kr");
    const r = await Promise.all([approveOrders(s, "standard", [o.id]), approveOrders(s, "standard", [o.id])]);
    expect(r[0].sent + r[1].sent).toBe(1);
    expect(await withSeller(s, (tx) => tx`select * from purchase_orders`)).toHaveLength(1);
    const [after] = await listOrders(s);
    expect(after).toMatchObject({ status: "ordered", po_status: "sent", cost_krw: 7000, supplier_name: "한빛상사" });
  });

  it("공급사 없는 상품은 건너뛰고 알려 준다", async () => {
    const s = await signUp("nosup@test.kr", "pw-12345678", "N");
    await createManual(s, { ...base, title: "공급사없음" });
    await createTestOrder(s);
    const [o] = await listOrders(s);
    expect(await approveOrders(s, "standard", [o.id])).toEqual({ sent: 0, skipped: ["공급사없음"] });
  });

  it("고객 정보는 가려서 보이고, 발주서에서만 풀린다", async () => {
    const { s, sup, o } = await sellerWithOrder("pii@test.kr");
    expect(o.recipient_masked).toBe("김**트 · 010-****-5678 · 서울 강남구 …");
    const [raw] = await withSeller(s, (tx) => tx`select recipient_enc from orders`);
    expect(raw.recipient_enc).not.toContain("김테스트");
    await approveOrders(s, "standard", [o.id]);
    const sheet = await purchaseSheet(s, sup);
    expect(sheet.count).toBe(1);
    expect(sheet.csv).toContain('"김테스트","010-1234-5678","06236","서울 강남구 테헤란로 123 4층"');
  });
});

describe("송장과 지급", () => {
  it("공급사 링크로 송장을 넣으면 테무 등록(테스트)까지 가고, 지급액이 잡힌다", async () => {
    const { s, sup, o } = await sellerWithOrder("ship@test.kr");
    await approveOrders(s, "standard", [o.id]);
    const [{ po_id }] = await listOrders(s);
    const other = await createSupplier(s, { name: "다른공급", connectType: "link", email: null, memo: "" });

    await expect(submitTracking(s, po_id!, "CJ대한통운", "1234-5678-9012", other)).rejects.toThrow(/없는 발주/);
    await expect(submitTracking(s, po_id!, "아무택배", "123456789012", sup)).rejects.toThrow(/택배사/);
    await submitTracking(s, po_id!, "CJ대한통운", "1234-5678-9012", sup);

    const [done] = await listOrders(s);
    expect(done).toMatchObject({ po_status: "pushed", tracking_number: "123456789012" });
    expect((await listSuppliers(s)).find((x) => x.id === sup)!.unpaid_krw).toBe(7000);
    expect(await markPaid(s, sup, "12/9 이체")).toBe(7000);
    expect((await listSuppliers(s)).find((x) => x.id === sup)!.unpaid_krw).toBe(0);
    await expect(markPaid(s, sup, "")).rejects.toThrow(/지급할 발주가 없어요/);
  });
});

describe("mask", () => {
  it("masks names and phones", () => {
    expect(maskName("홍길동")).toBe("홍*동");
    expect(maskName("남궁민수")).toBe("남**수");
    expect(maskName("이산")).toBe("이*");
    expect(maskPhone("+82 10-9876-5432")).toBe("010-****-5432");
    expect(maskPhone("010 9876 5432")).toBe("010-****-5432");
  });
});
