import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));

const { sql, withSeller } = await import("@/lib/db");
const { signUp, logIn } = await import("@/lib/auth");
const { balance } = await import("@/lib/credits");
const { adminSetPlan } = await import("@/lib/admin");
const { sellerPlan, createManual } = await import("@/lib/products");
const { createSupplier } = await import("@/lib/suppliers");
const { createTestOrder, listOrders, shipUrgency } = await import("@/lib/orders");
const { requestPasswordReset, resetPassword, deleteAccount, dailyMaintenance, cronAuthorized } = await import("@/lib/ops");
const { sha256 } = await import("@/lib/crypto");

afterAll(() => sql.end());

describe("요금제 기간", () => {
  it("같은 요금제는 이어 붙이고, 지나면 바로 무료로 보고, 정리 작업이 무료로 바꾼다", async () => {
    const s = await signUp("ops-plan@test.kr", "pw-12345678", "P");
    await adminSetPlan(s, "standard", 1);
    const [a] = await sql`select plan_until from sellers where id = ${s}`;
    await adminSetPlan(s, "standard", 2);
    const [b] = await sql`select plan_until from sellers where id = ${s}`;
    const months = (b.plan_until - a.plan_until) / 864e5;
    expect(months).toBeGreaterThan(58); expect(months).toBeLessThan(63);
    await sql`update sellers set plan_until = now() - interval '1 minute' where id = ${s}`;
    expect(await sellerPlan(s)).toBe("free");
    await dailyMaintenance();
    expect((await sql`select plan, plan_until from sellers where id = ${s}`)[0]).toEqual({ plan: "free", plan_until: null });
    await expect(adminSetPlan(s, "pro", 0)).rejects.toThrow();
  });
});

describe("발송 기한", () => {
  it("기한은 주문 시각 + 발송 소요일, 공급사가 보내면 표시하지 않는다", async () => {
    const s = await signUp("ops-due@test.kr", "pw-12345678", "D");
    const sup = await createSupplier(s, { name: "공급", connectType: "link", email: null, memo: "" });
    await createManual(s, { title: "컵", priceKrw: 9000, costKrw: 4000, stock: 1, images: [], sourceText: "", supplierId: sup });
    await createTestOrder(s);
    const [o] = await listOrders(s);
    expect(+o.ship_by - +o.ordered_at).toBe(2 * 864e5);
    expect(o.cost_krw).toBe(4000); // 발주 전에도 공급가가 보인다
    const now = +o.ordered_at;
    expect(shipUrgency(o, now)).toBeNull();
    expect(shipUrgency(o, now + 1.5 * 864e5)).toBe("soon");
    expect(shipUrgency(o, now + 3 * 864e5)).toBe("late");
    expect(shipUrgency({ ...o, status: "ordered", po_status: "pushed" }, now + 3 * 864e5)).toBeNull();
  });
});

describe("비밀번호 재설정", () => {
  it("토큰은 한 번만, 1시간 안에만 쓰이고 바꾸면 세션이 다 지워진다", async () => {
    const s = await signUp("ops-reset@test.kr", "pw-12345678", "R");
    await sql`insert into sessions (token_hash, seller_id, expires_at) values ('x', ${s}, now() + interval '1 day')`;
    await requestPasswordReset("ops-nobody@test.kr"); // 없는 이메일도 조용히 끝남
    await requestPasswordReset("ops-reset@test.kr");
    const token = "known-token";
    await sql`update password_resets set token_hash = ${sha256(token)} where seller_id = ${s}`;
    await expect(resetPassword(token, "short")).rejects.toThrow("8자");
    expect(await resetPassword(token, "new-pass-123")).toBe(s);
    expect(await logIn("ops-reset@test.kr", "new-pass-123")).toBe(s);
    expect((await sql`select count(*)::int as n from sessions where seller_id = ${s}`)[0].n).toBe(0);
    await expect(resetPassword(token, "another-123")).rejects.toThrow("만료");
    await requestPasswordReset("ops-reset@test.kr");
    await sql`update password_resets set token_hash = ${sha256("old")}, expires_at = now() - interval '1 second' where seller_id = ${s}`;
    await expect(resetPassword("old", "another-123")).rejects.toThrow("만료");
  });
});

describe("탈퇴", () => {
  it("비밀번호가 맞아야 지우고, 같은 이메일로 다시 가입하면 가입 선물은 없다", async () => {
    const s = await signUp("ops-bye@test.kr", "pw-12345678", "B");
    await expect(deleteAccount(s, "wrong-pass")).rejects.toThrow();
    await deleteAccount(s, "pw-12345678");
    expect(await sql`select 1 from sellers where id = ${s}`).toHaveLength(0);
    const again = await signUp("ops-bye@test.kr", "pw-12345678", "B");
    expect(await withSeller(again, (tx) => balance(tx, again))).toBe(0);
  });
});

describe("정리 작업", () => {
  it("끝난 지 90일 넘은 주문의 받는 분 정보만 지운다", async () => {
    const s = await signUp("ops-pii@test.kr", "pw-12345678", "I");
    await createManual(s, { title: "펜", priceKrw: 1000, costKrw: 500, stock: 1, images: [], sourceText: "", supplierId: null });
    await createTestOrder(s);
    await createTestOrder(s).catch(() => {}); // 같은 밀리초면 번호가 겹칠 수 있음
    const orders = await listOrders(s);
    await sql`update orders set ordered_at = now() - interval '100 days' where seller_id = ${s}`;
    await sql`update orders set status = 'manual' where id = ${orders[0].id}`;
    await dailyMaintenance();
    const rows = await sql`select id, recipient_enc, recipient_masked from orders where seller_id = ${s}`;
    const done = rows.find((r) => r.id === orders[0].id)!;
    expect(done.recipient_enc).toBe("");
    for (const r of rows.filter((r) => r.id !== orders[0].id)) expect(r.recipient_enc).not.toBe(""); // 아직 안 끝난 주문은 그대로
  });

  it("정기 실행 주소는 비밀값이 맞을 때만", () => {
    process.env.CRON_SECRET = "abc";
    expect(cronAuthorized(new Request("http://x", { headers: { authorization: "Bearer abc" } }))).toBe(true);
    expect(cronAuthorized(new Request("http://x", { headers: { authorization: "Bearer abd" } }))).toBe(false);
    delete process.env.CRON_SECRET;
    expect(cronAuthorized(new Request("http://x", { headers: { authorization: "Bearer undefined" } }))).toBe(false);
  });
});
