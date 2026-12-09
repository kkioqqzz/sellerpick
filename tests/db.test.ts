import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));
vi.mock("@/lib/detail-page", () => ({
  generateDetailPage: vi.fn(async () => ({
    goodsName: "텀블러", headline: "h", bulletPoints: ["a"], description: "d", sections: [], searchKeywords: [], checkBeforeUpload: [],
  })),
}));

const { sql, withSeller } = await import("@/lib/db");
const { signUp } = await import("@/lib/auth");
const { balance } = await import("@/lib/credits");
const { createManual, generateDetail, getProduct, listProducts, uploadToTemu } = await import("@/lib/products");
const { generateDetailPage } = await import("@/lib/detail-page");

const fields = { title: "텀블러", priceKrw: 12900, costKrw: 7000, stock: 5, images: ["https://a/1.jpg", "https://a/2.jpg", "https://a/3.jpg"], sourceText: "" };

afterAll(() => sql.end());

describe("셀러 데이터 분리", () => {
  it("다른 셀러의 상품은 목록·조회·수정 어디서도 안 보인다", async () => {
    const a = await signUp("a@test.kr", "pw-aaaa", "A");
    const b = await signUp("b@test.kr", "pw-bbbb", "B");
    const pid = await createManual(a, fields);

    expect(await listProducts(a)).toHaveLength(1);
    expect(await listProducts(b)).toHaveLength(0);
    expect(await getProduct(b, pid)).toBeNull();
    const changed = await withSeller(b, (tx) => tx`update products set title = 'hacked' where id = ${pid}`);
    expect(changed.count).toBe(0);
    await expect(withSeller(b, (tx) => tx`insert into products (seller_id, title) values (${a}, 'x')`)).rejects.toThrow(/row-level security/);
  });

  it("셀러 설정 없이 쿼리하면 아무것도 못 본다(실패로 닫힘)", async () => {
    await expect(sql.begin(async (tx) => { await tx`set local role sellerpick_app`; return tx`select * from products`; }))
      .rejects.toThrow(/app.seller_id|uuid/); // 풀 연결에선 빈 값으로 남아 uuid 변환 오류가 난다. 어느 쪽이든 조회 실패
  });
});

describe("크레딧과 상세페이지", () => {
  it("생성하면 1 차감, 실패하면 돌려주고, 0이면 막는다", async () => {
    const s = await signUp("c@test.kr", "pw-cccc", "C");
    const pid = await createManual(s, fields);
    const bal = () => withSeller(s, (tx) => balance(tx, s));
    expect(await bal()).toBe(3);

    await generateDetail(s, "free", pid);
    expect(await bal()).toBe(2);
    expect((await getProduct(s, pid))!.status).toBe("generated");

    vi.mocked(generateDetailPage).mockRejectedValueOnce(new Error("api down"));
    await expect(generateDetail(s, "free", pid)).rejects.toThrow("api down");
    expect(await bal()).toBe(2);

    await generateDetail(s, "free", pid);
    await generateDetail(s, "free", pid);
    await expect(generateDetail(s, "free", pid)).rejects.toThrow(/크레딧이 부족/);
    expect(await bal()).toBe(0);
  });
});

describe("테무 등록", () => {
  it("연결 전에는 테스트 모드로 올리고, 같은 상품을 두 번 올리지 않는다", async () => {
    const s = await signUp("d@test.kr", "pw-dddd", "D");
    const pid = await createManual(s, fields);
    await expect(uploadToTemu(s, pid)).rejects.toThrow(/상세페이지를 만든 상품만/);
    await generateDetail(s, "free", pid);

    const results = await Promise.allSettled([uploadToTemu(s, pid), uploadToTemu(s, pid)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const p = (await getProduct(s, pid))!;
    expect(p.status).toBe("uploaded");
    expect(p.temu_goods_id).toMatch(/^TEST-/);
  });
});
