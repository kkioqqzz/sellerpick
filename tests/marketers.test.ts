import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));

const { sql, withSeller } = await import("@/lib/db");
const { signUp } = await import("@/lib/auth");
const { myInviteCode } = await import("@/lib/invites");
import type { Source } from "@/lib/marketers";
const M = await import("@/lib/marketers");
const P = await import("@/lib/payouts");
const { dailyMaintenance } = await import("@/lib/ops");

afterAll(() => sql.end());

let n = 0;
const seller = (code = "", ...refs: (string | undefined)[]) => signUp(`mk-${++n}@test.kr`, "pw-xxxx", `셀러${n}`, code, refs);
const click = async (code: string, source: Source = "etc", prev?: string) => (await M.trackClick(code, source, prev, "Mozilla")) ?? undefined;
const signup = async (sellerId: string) => (await sql`select marketer_id, source from marketer_signups where seller_id = ${sellerId}`)[0];
const row = async (id: string, month: string) => (await P.monthRows(month, id))[0];

describe("수수료 계산", () => {
  it("부가세를 뺀 금액이 기준이고, 결제 셀러 수로 20·25·30%가 된다", () => {
    expect([39000, 79000, 10000, -39000].map(P.netOf)).toEqual([35454, 71818, 9090, -35454]);
    expect([0, 1, 9, 10, 29, 30, 100].map((x) => P.rateFor(x))).toEqual([20, 20, 20, 25, 25, 30, 30]);
    expect(P.rateFor(50, 15)).toBe(15);
    expect(P.taxOf(124545)).toBe(2490 + 240);
    expect(P.taxOf(100_000)).toBe(2200);
  });
});

describe("추천 코드 할인", () => {
  it("코드나 링크로 가입하면 첫 요금제 결제만 할인하고, 약속한 할인율은 나중에 안 바뀐다", async () => {
    const { id } = await M.issueMarketer("할인", "sale", null);
    const byLink = await seller("", await click("sale", "tiktok")), byCode = await seller("SALE"), plain = await seller();
    await M.setMarketerDiscount(id, 20);
    const later = await seller("sale");
    expect(await Promise.all([byLink, byCode, plain, later].map(P.firstDiscount))).toEqual([30, 30, 0, 20]);
    expect([P.discounted(39000, 30), P.discounted(79000, 30), P.discounted(39000, 0), P.discounted(39000, 33)]).toEqual([27300, 55300, 39000, 26130]);

    await P.recordPayment(byLink, "credit", 10000); // 크레딧 충전은 첫 결제로 치지 않는다
    expect(await P.firstDiscount(byLink)).toBe(30);
    await P.recordPayment(byLink, "plan", 27300);
    expect(await P.firstDiscount(byLink)).toBe(0);
    expect((await row(id, P.today().slice(0, 7))).net).toBe(9090 + 24818); // 할인된 금액에서 부가세를 뺀다
    const [p] = await sql`select id from payments where seller_id = ${byLink} and kind = 'plan'`;
    await P.refundPayment(p.id, 27300); // 전액 환불하면 할인이 다시 살아난다
    expect(await P.firstDiscount(byLink)).toBe(30);

    await M.setSignupExcluded(id, byCode, true); // 본인 계정으로 드러나면 할인도 없다
    expect(await P.firstDiscount(byCode)).toBe(0);
    await expect(M.setMarketerDiscount(id, 51)).rejects.toThrow("0~50%");
  });
});

describe("링크와 로그인", () => {
  it("클릭은 이어서 눌러도 한 번, 미리보기 봇은 빼고, 없는 링크는 안 잡는다", async () => {
    const { id } = await M.issueMarketer("클릭", "click", null);
    const t = await click("click", "tiktok");
    expect(await click("click", "tiktok", t)).toBe(t);
    expect(await click("click", "etc", t)).toBe(t); // 어디서 왔는지 모르면 먼저 알던 SNS를 지킨다
    expect(await click("click", "threads", t)).not.toBe(t);
    expect(await M.trackClick("click", "tiktok", undefined, "facebookexternalhit/1.1")).toBeNull();
    expect(await click("nobody", "tiktok")).toBeUndefined();
    expect((await row(id, P.today().slice(0, 7))).clicks).toBe(2);
    await expect(M.issueMarketer("또", "CLICK", null)).rejects.toThrow("이미 쓰는");
    await expect(M.issueMarketer("x", "a b", null)).rejects.toThrow("링크 끝 글자");
  });

  it("가입은 적은 코드 → 마지막 링크 순서로 한쪽에만 잡히고, 멈춘 마케터는 안 잡힌다", async () => {
    const a = await M.issueMarketer("가", "mk-a", null), b = await M.issueMarketer("나", "mk-b", null);
    expect(await signup(await seller("", await click("mk-a", "instagram")))).toEqual({ marketer_id: a.id, source: "instagram" });
    expect(await signup(await seller("MK-B", await click("mk-a", "instagram")))).toEqual({ marketer_id: b.id, source: "etc" });
    const friend = await seller();
    const invited = await seller(await myInviteCode(friend), await click("mk-a", "tiktok")); // 친구 초대 코드가 이긴다
    expect(await signup(invited)).toBeUndefined();
    expect((await sql`select invited_by from sellers where id = ${invited}`)[0].invited_by).toBe(friend);
    const old = await click("mk-a", "tiktok"), last = await click("mk-b", "kakao");
    expect(await signup(await seller("", old, last))).toEqual({ marketer_id: b.id, source: "kakao" }); // 표가 둘이면 마지막에 누른 쪽
    expect(await signup(await seller("", "x' or 1=1"))).toBeUndefined();
    await M.setMarketerActive(a.id, false);
    expect(await signup(await seller("", old))).toBeUndefined();
    await expect(seller("mk-a")).rejects.toThrow("초대 코드를 찾을 수 없어요");
  });

  it("링크 하나로 어느 SNS인지 나눈다", () => {
    const from = (referer: string | null, ua = "Mozilla/5.0", tag: string | null = null) => M.detectSource(tag, referer, ua);
    expect([
      from("https://l.instagram.com/"), from("https://www.youtube.com/redirect"), from("android-app://com.google.android.youtube/"), from("https://t.co/abc"), from("https://m.blog.naver.com/x"),
      from(null, "Mozilla/5.0 (iPhone) Barcelona 340.0"), from(null, "Mozilla/5.0 (iPhone) Instagram 300.0"), from(null, "Mozilla/5.0 KAKAOTALK 11.0 (INAPP)"),
      from(null, "Mozilla/5.0 musical_ly_35 BytedanceWebview"), from(null), from("https://example.com/?u=instagram"), from("엉터리"), from("https://l.instagram.com/", "", "youtube"), from(null, "", "toString"),
    ]).toEqual(["instagram", "youtube", "youtube", "x", "naver", "threads", "instagram", "kakao", "tiktok", "etc", "etc", "etc", "youtube", "etc"]);
  });

  it("클릭한 사람이 가입, 첫 사용, 재결제, 환불까지 한 줄로 이어지고 30일이 지나면 끊긴다", async () => {
    const { id } = await M.issueMarketer("여정", "trip", null);
    const s = await seller("", await click("trip", "youtube"));
    await seller("trip"); // 코드만 적은 사람은 클릭이 없다
    await sql`insert into products (seller_id, title) values (${s}, '사과')`;
    await P.recordPayment(s, "plan", 27300, "2026-11-10");
    await P.recordPayment(s, "plan", 39000, "2026-12-10");
    const one = async () => (await M.journeys(id)).find((j) => j.seller_id === s)!;
    expect(await one()).toMatchObject({ no: 1, source: "youtube", clicked_at: expect.any(Date), used_at: expect.any(Date), first_paid: "2026-11-10", last_paid: "2026-12-10", pays: 2, paid_krw: 66300 });
    const [p] = await sql`select id from payments where seller_id = ${s} and amount_krw = 39000`;
    await P.refundPayment(p.id, 39000);
    expect(await one()).toMatchObject({ pays: 1, last_paid: "2026-11-10" });
    expect((await M.journeys(id)).find((j) => j.no === 2)).toMatchObject({ clicked_at: null, source: "etc", pays: 0, first_paid: null });

    const t = await click("trip", "tiktok");
    await sql`update marketer_clicks set last_at = now() - interval '31 days' where token = ${t!}`;
    expect(await signup(await seller("", t))).toBeUndefined();
    expect(await click("trip", "tiktok", t)).not.toBe(t);
    await dailyMaintenance();
    expect(await sql`select 1 from marketer_clicks where token = ${t!}`).toHaveLength(0);
    expect(await one()).toMatchObject({ source: "youtube" });
  });

  it("시작 링크는 한 번만 쓰고, 다섯 번 틀리면 막힌다", async () => {
    const { id, setupToken } = await M.issueMarketer("로그인", "login-m", null);
    expect(await M.marketerLogIn("login-m", "whatever1")).toBeNull(); // 비밀번호를 정하기 전
    expect(await M.setMarketerPassword(setupToken, "password-1")).toBe(id);
    await expect(M.setMarketerPassword(setupToken, "password-2")).rejects.toThrow("만료");
    expect(await M.marketerLogIn("login-m", "password-1")).toBe(id);
    for (let i = 0; i < 5; i++) expect(await M.marketerLogIn("login-m", "wrong", "9.9.9.9")).toBeNull();
    await expect(M.marketerLogIn("login-m", "password-1")).rejects.toThrow("너무 많아요");
  });

  it("셀러 권한으로는 마케터·입금 표를 못 읽는다", async () => {
    const s = await seller();
    await expect(withSeller(s, (tx) => tx`select * from marketers`)).rejects.toThrow(/permission denied/);
    await expect(withSeller(s, (tx) => tx`select * from payments`)).rejects.toThrow(/permission denied/);
  });

  it("계좌는 암호화해서 저장한다", async () => {
    const { id } = await M.issueMarketer("계좌", "bank-m", null);
    await M.saveBank(id, { bank: "국민", account: "123-456-7890", holder: "김" });
    const { bank_enc } = (await M.marketerById(id))!;
    expect(bank_enc).not.toContain("7890");
    expect(M.readBank(bank_enc)!.account).toBe("123-456-7890");
  });
});

// 날짜를 옛날로 두어 정산 확정까지 돌려 본다.
describe("정산", () => {
  it("입금 → 환불 → 확정 → 이월 → 정산 뒤 환불까지 금액이 맞는다", async () => {
    const big = await M.issueMarketer("많이", "big", null), small = await M.issueMarketer("적게", "small", null);
    const s = await Promise.all(Array.from({ length: 11 }, async () => seller("", await click("big", "tiktok"))));
    for (const x of s) await P.recordPayment(x, "plan", 39000, "2026-01-10");
    await P.recordPayment(s[0], "credit", 10000, "2026-01-20");
    const one = await seller("small");
    const onePay = await P.recordPayment(one, "plan", 39000, "2026-01-31");
    const stranger = await seller();
    await P.recordPayment(stranger, "plan", 79000, "2026-01-05"); // 마케터 없는 입금

    expect(await row(big.id, "2026-01")).toMatchObject({ sellers: 11, net: 35454 * 11 + 9090, rate: 25 });

    // 본인 계정을 빼면 결제 셀러 수도 준다
    await M.setSignupExcluded(big.id, s[10], true);
    expect(await row(big.id, "2026-01")).toMatchObject({ sellers: 10, rate: 25 });
    // 정산 전 전액 환불: 9명이 되어 20%로 내려간다
    const [p9] = await sql`select id from payments where seller_id = ${s[9]}`;
    await expect(P.refundPayment(p9.id, 40000)).rejects.toThrow("39,000원까지");
    await P.refundPayment(p9.id, 39000);
    const net = 35454 * 9 + 9090, fee = Math.floor(net * 0.2);
    expect(await row(big.id, "2026-01")).toMatchObject({ sellers: 9, net, rate: 20, fee });
    expect((await P.sourceStats(big.id, "2026-01"))[0]).toMatchObject({ source: "tiktok", sellers: 9 });

    await expect(P.closeMonth("2026-01", "2026-02-14")).rejects.toThrow("2026-02-15");
    await P.recordPayment(one, "plan", 39000, "2026-02-28");
    await expect(P.closeMonth("2026-02", "2026-03-15")).rejects.toThrow("2026-01 정산부터");
    await P.closeMonth("2026-01", "2026-02-15");
    await expect(P.closeMonth("2026-01", "2026-02-15")).rejects.toThrow("이미 확정");

    const [b1] = await P.settlements({ marketerId: big.id });
    expect(b1).toMatchObject({ fee_krw: fee, tax_krw: P.taxOf(fee), payout_krw: fee - P.taxOf(fee), status: "confirmed" });
    const [s1] = await P.settlements({ marketerId: small.id });
    expect(s1).toMatchObject({ fee_krw: 7090, payout_krw: 0, status: "carried" }); // 1만 원 미만

    await P.markSettlementPaid(big.id, "2026-01");
    await expect(P.markSettlementPaid(big.id, "2026-01")).rejects.toThrow("이미 지급");

    // 다음 달: 이월 7,090 + 7,090 = 14,180
    await P.closeMonth("2026-02", "2026-03-15");
    expect((await P.settlements({ marketerId: small.id, month: "2026-02" }))[0]).toMatchObject({ fee_krw: 7090, carried_krw: 7090, tax_krw: P.taxOf(14180), status: "confirmed" });

    // 이미 확정한 달의 결제를 환불하면 이번 달에서, 그때 준 20%만큼 뺀다
    await P.refundPayment(onePay, 39000);
    const now = P.today().slice(0, 7);
    expect(await row(small.id, now)).toMatchObject({ sellers: 0, net: 0, fee: -7090, carried: 0 }); // 준 만큼만
    // 확정한 달로 늦게 적은 입금은 다음 열린 달로
    await P.recordPayment(one, "credit", 10000, "2026-01-15");
    expect(await row(small.id, "2026-03")).toMatchObject({ net: 9090 });
  });

  it("첫 결제부터 12개월까지만 나누고, 같은 입금을 바로 또 적으면 막는다", async () => {
    const m = await M.issueMarketer("일년", "year", 30);
    const s = await seller("year");
    await P.recordPayment(s, "plan", 39000, "2025-11-10");
    await expect(P.recordPayment(s, "plan", 39000, "2025-11-10")).rejects.toThrow("방금 기록");
    await P.recordPayment(s, "credit", 39000, "2026-11-09");
    await P.recordPayment(s, "credit", 20000, "2026-11-10"); // 12개월이 지난 날
    expect(await row(m.id, "2026-11")).toMatchObject({ net: 35454, rate: 30, fee: 10636 });
  });

  it("요금제를 못 켜면 입금 기록도 남지 않는다", async () => {
    const s = await seller();
    await expect(P.withPayment(s, "plan", 39000, async () => { throw new Error("실패"); })).rejects.toThrow("실패");
    expect(await sql`select 1 from payments where seller_id = ${s}`).toHaveLength(0);
  });
});
