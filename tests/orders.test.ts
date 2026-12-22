import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));

const { sql, withSeller } = await import("@/lib/db");
const { signUp } = await import("@/lib/auth");
const { createManual, getProduct } = await import("@/lib/products");
const { createSupplier, supplierByToken, listSuppliers, linkUrl } = await import("@/lib/suppliers");
const { applyTrackingFile, approveOrders, createTestOrder, runAutoOrder, listOrders, markPaid, orderInfo, purchaseSheet, setSheetTemplate, sheetGroups, sheetText, submitTracking, templateFromFile } = await import("@/lib/orders");
const { buildSheet, encodeCp949, readBook, readTable } = await import("@/lib/order-sheet");
const { maskName, maskPhone } = await import("@/lib/mask");

const base = { priceKrw: 12900, costKrw: 7000, stock: 5, images: [], sourceText: "" };
afterAll(() => sql.end());

async function sellerWithOrder(email: string) {
  const s = await signUp(email, "pw-12345678", "셀러");
  const sup = await createSupplier(s, { name: "한빛상사", connectType: "link", email: null, memo: "" });
  await createManual(s, { ...base, title: "텀블러", supplierId: sup, supplierCode: "A-777" });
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
    const [head, row] = await readTable(sheet.data, sheet.filename);
    expect(head.slice(0, 8)).toEqual(["주문번호", "상품명", "옵션", "수량", "받는분", "연락처", "우편번호", "주소"]);
    expect(row.slice(4, 8)).toEqual(["김테스트", "010-1234-5678", "06236", "서울 강남구 테헤란로 123 4층"]);
  });
});

describe("엑셀 발주서", () => {
  it("새 발주만 한 번 담고, 공급처 양식(안내 줄·칸·형식)을 따른다", async () => {
    const { s, sup, o } = await sellerWithOrder("sheet@test.kr");
    await approveOrders(s, "standard", [o.id]);
    expect((await sheetGroups(s))[0]).toMatchObject({ name: "한빛상사", fresh: 1, waiting: 0, custom: false });

    // 도매몰 대량 주문 양식처럼 위에 안내 줄이 있고, 한글 엑셀용 CP949 CSV 인 양식.
    const csv = encodeCp949("대량주문 양식 (2행부터 입력)\r\n상품번호,옵션정보,주문수량,수취인명,수취인 휴대폰,우편번호,배송지 주소,배송메세지,주문자명,옵션코드\r\n");
    const t = await templateFromFile(s, sup, csv, "양식.csv");
    expect(t).toMatchObject({ format: "csv-cp949", pre: [["대량주문 양식 (2행부터 입력)"]] });
    expect(t.columns.map((c) => c.f)).toEqual(["code", "option", "qty", "name", "phone", "zip", "addr", "memo", "sender", null]);
    await setSheetTemplate(s, sup, { ...t, senderPhone: "010-9999-0000" });

    const first = await purchaseSheet(s, sup, { onlyNew: true });
    expect(first).toMatchObject({ count: 1, ext: "csv" });
    const rows = (await readBook(first.data, first.filename)).sheets[0].rows;
    expect(rows[1][0]).toBe("상품번호");
    expect(rows[2]).toEqual(["A-777", "기본", "1", "김테스트", "010-1234-5678", "06236", "서울 강남구 테헤란로 123 4층", "", "셀러", ""]);
    expect((await purchaseSheet(s, sup, { onlyNew: true })).count).toBe(0);
    expect((await purchaseSheet(s, sup)).count).toBe(1);
    expect((await sheetGroups(s))[0]).toMatchObject({ fresh: 0, waiting: 1, custom: true });
    expect((await sheetText(s, sup, false)).text.split("\n")[1].split("\t")[3]).toBe("김테스트");
    expect(await orderInfo(s, o.id)).toMatchObject({ 받는분: "김테스트", 주소: "서울 강남구 테헤란로 123 4층", 상품코드: "A-777" });
  });

  it("공급처가 채워 보낸 송장 파일로 한 번에 송장을 넣는다", async () => {
    const { s, sup, o } = await sellerWithOrder("bulk@test.kr");
    await approveOrders(s, "standard", [o.id]);
    const back = (await buildSheet({ columns: [{ h: "주문번호", f: "orderNo" }, { h: "택배사", f: "carrier" }, { h: "송장번호", f: "tracking" }] }, [
      { orderNo: o.temu_order_sn, carrier: "대한통운", tracking: "6012-3456-7890" },
      { orderNo: "TEST-없음", carrier: "CJ", tracking: "601234567891" },
    ])).data;
    const other = await createSupplier(s, { name: "남의공급", connectType: "link", email: null, memo: "" });
    expect((await applyTrackingFile(s, back, "송장.xlsx", other)).done).toBe(0);

    const r = await applyTrackingFile(s, back, "송장.xlsx", sup);
    expect(r).toMatchObject({ done: 1, same: 0, problems: [{ orderNo: "TEST-없음", reason: "셀러픽에 없는 주문번호" }] });
    expect((await listOrders(s))[0]).toMatchObject({ po_status: "pushed", carrier: "CJ대한통운", tracking_number: "601234567890" });
    expect((await applyTrackingFile(s, back, "송장.xlsx", sup)).same).toBe(1);
  });

  it("주문번호 없는 공급처 자체 송장 파일은 받는분·연락처로 찾는다", async () => {
    const { s, sup, o } = await sellerWithOrder("person@test.kr");
    await approveOrders(s, "standard", [o.id]);
    // 엑셀이 앞자리 0 을 지운 연락처, 택배사 코드, 6.0E+11 로 망가진 줄.
    const file = Buffer.from("수취인,연락처,택배사코드,운송장번호\n김테스트,1012345678,CJGLS,601234567890\n박없음,01000000000,04,6.01235E+11\n");
    const r = await applyTrackingFile(s, file, "회신.csv", sup);
    expect(r.done).toBe(1);
    expect(r.problems[0].reason).toMatch(/잘렸어요/);
    expect((await listOrders(s))[0]).toMatchObject({ carrier: "CJ대한통운", tracking_number: "601234567890" });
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

describe("승인 없이 발주서로", () => {
  it("공급처가 정해진 새 주문은 바로 발주서에 들어가고, 공급처를 나중에 정해도 넘어간다", async () => {
    const s = await signUp("noapprove@test.kr", "pw-12345678", "셀러");
    const sup = await createSupplier(s, { name: "바로공급", connectType: "email", email: "x@example.com", memo: "" });
    const pid = await createManual(s, { ...base, title: "공급처없음" });
    await createTestOrder(s, "standard");
    expect((await listOrders(s))[0]).toMatchObject({ status: "new" });
    await withSeller(s, (tx) => tx`update products set supplier_id = ${sup} where id = ${pid}`);
    await runAutoOrder(s, "standard");
    expect((await listOrders(s))[0]).toMatchObject({ status: "ordered", po_status: "sent" });

    await createManual(s, { ...base, title: "텀블러", supplierId: sup });
    await createTestOrder(s, "standard");
    expect((await listOrders(s)).every((o) => o.po_status === "sent")).toBe(true);
    expect((await sheetGroups(s))[0]).toMatchObject({ fresh: 2 });
  });
});
