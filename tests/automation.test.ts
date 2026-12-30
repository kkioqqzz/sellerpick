import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) }));
vi.mock("@/lib/cs-bot", () => ({
  botAnswer: vi.fn(async (_shop: unknown, order: string | null, history: { body: string }[]) =>
    history.at(-1)!.body.includes("환불") ? { answer: "확인해 볼게요.", handoff: true, handoffReason: "환불 요청" }
      : { answer: order ? `조회 결과: ${order}` : "배송은 2~3일 걸려요.", handoff: false, handoffReason: "" }),
}));

const { sql, withSeller } = await import("@/lib/db");
const { signUp, logIn } = await import("@/lib/auth");
const { createManual } = await import("@/lib/products");
const { createSupplier, listSuppliers } = await import("@/lib/suppliers");
const { approveOrders, cancelOrder, createTestOrder, listOrders, markPaid, resolveClaim, submitTracking } = await import("@/lib/orders");
const { addDeposit, saveAutomation, setTrusted } = await import("@/lib/automation");
const { customerSays, getCsSettings, listConversations, saveCsSettings, sellerReply, shopBySlug, visitorConversation } = await import("@/lib/cs");
const { balance } = await import("@/lib/credits");
const { SIGNUP_BONUS_CREDITS } = await import("@/lib/plans");

afterAll(() => sql.end());
const base = { priceKrw: 12900, stock: 5, images: [], sourceText: "" };

async function setup(email: string, cost = 7000) {
  const s = await signUp(email, "pw-12345678", "셀러");
  const sup = await createSupplier(s, { name: "예치금공급", connectType: "link", email: null, memo: "" });
  await createManual(s, { ...base, costKrw: cost, title: "텀블러", supplierId: sup });
  return { s, sup };
}
const supOf = async (s: string, id: string) => (await listSuppliers(s)).find((x) => x.id === id)!;
// 첫 거래: 테스트 주문 → 승인 → 송장까지 끝낸 주문 id
async function firstDeal(s: string) {
  await createTestOrder(s, "pro");
  const [o] = await listOrders(s);
  await approveOrders(s, "pro", [o.id]);
  const poId = (await listOrders(s)).find((x) => x.id === o.id)!.po_id!;
  await submitTracking(s, poId, "CJ대한통운", "111122223333");
  return o.id;
}

describe("자동 발주·자동 지급", () => {
  it("결과를 한 번 보기 전엔 믿고 맡길 수 없고, 프로가 아니면 켤 수 없다", async () => {
    const { s, sup } = await setup("auto1@test.kr");
    await expect(setTrusted(s, sup, true)).rejects.toThrow(/송장까지 끝난 발주/);
    await expect(saveAutomation(s, "standard", { auto_order: true, auto_pay: false, pay_per_order_limit_krw: 1, pay_daily_limit_krw: 1 }))
      .rejects.toThrow(/프로/);
  });

  it("믿고 맡긴 공급사 주문은 들어오자마자 발주되고 예치금에서 한도 안에서 지급된다", async () => {
    const { s, sup } = await setup("auto2@test.kr");
    const firstId = await firstDeal(s);
    await markPaid(s, sup, "첫 거래 이체");
    await setTrusted(s, sup, true);
    await saveAutomation(s, "pro", { auto_order: true, auto_pay: true, pay_per_order_limit_krw: 10000, pay_daily_limit_krw: 15000 });
    await addDeposit(s, sup, 30000, "선입금");

    await createTestOrder(s, "pro"); // 7,000 지급 (오늘 7,000)
    await createTestOrder(s, "pro"); // 7,000 지급 (오늘 14,000)
    await createTestOrder(s, "pro"); // 일일 한도 15,000 넘음 → 보류
    const orders = (await listOrders(s)).filter((o) => o.id !== firstId);
    expect(orders.every((o) => o.status === "ordered")).toBe(true);
    expect(orders.filter((o) => o.payout_id)).toHaveLength(2);
    expect(orders.find((o) => !o.payout_id)!.pay_hold_reason).toBe("오늘 한도를 넘었어요");
    expect((await supOf(s, sup)).deposit_krw).toBe(16000);
  });

  it("예치금 부족과 건별 한도는 보류로 남는다", async () => {
    const { s, sup } = await setup("auto3@test.kr", 12000);
    await firstDeal(s);
    await setTrusted(s, sup, true);
    await saveAutomation(s, "pro", { auto_order: true, auto_pay: true, pay_per_order_limit_krw: 10000, pay_daily_limit_krw: 100000 });
    await createTestOrder(s, "pro");
    expect((await listOrders(s))[0].pay_hold_reason).toBe("건별 한도를 넘었어요");
    await saveAutomation(s, "pro", { auto_order: true, auto_pay: true, pay_per_order_limit_krw: 50000, pay_daily_limit_krw: 100000 });
    await createTestOrder(s, "pro");
    expect((await listOrders(s))[0].pay_hold_reason).toBe("예치금이 부족해요");
  });
});

describe("취소와 환급", () => {
  it("지급한 발주가 취소되면 환급 대기, 다음 정산에서 빠진다", async () => {
    const { s, sup } = await setup("cancel@test.kr");
    const o1 = await firstDeal(s);
    await setTrusted(s, sup, true);
    await saveAutomation(s, "pro", { auto_order: true, auto_pay: true, pay_per_order_limit_krw: 50000, pay_daily_limit_krw: 100000 });
    await addDeposit(s, sup, 7000, "선입금");
    await createTestOrder(s, "pro");
    const [o2] = await listOrders(s);
    expect(o2.payout_id).not.toBeNull();

    await cancelOrder(s, o2.id, "고객 취소");
    expect((await supOf(s, sup)).claims_krw).toBe(7000);
    await expect(cancelOrder(s, o1, "늦은 취소")).rejects.toThrow(/반품/);

    // o1(송장 받음, 7,000) 지급할 때 환급 7,000 을 빼서 0원 지급
    expect(await markPaid(s, sup, "")).toBe(0);
    expect((await supOf(s, sup)).claims_krw).toBe(0);
  });

  it("환급을 예치금으로 돌려받을 수 있다", async () => {
    const { s, sup } = await setup("refund@test.kr");
    const o1 = await firstDeal(s);
    await setTrusted(s, sup, true);
    await saveAutomation(s, "pro", { auto_order: true, auto_pay: true, pay_per_order_limit_krw: 50000, pay_daily_limit_krw: 100000 });
    await addDeposit(s, sup, 7000, "선입금");
    await createTestOrder(s, "pro");
    await cancelOrder(s, (await listOrders(s))[0].id, "품절");
    const [claim] = await withSeller(s, (tx) => tx`select id from supplier_claims`);
    await resolveClaim(s, claim.id, "deposit");
    expect((await supOf(s, sup))).toMatchObject({ claims_krw: 0, deposit_krw: 7000 });
    await expect(resolveClaim(s, claim.id, "refunded")).rejects.toThrow(/이미 정리/);
  });
});

describe("로그인 제한", () => {
  it("같은 이메일로 5번 틀리면 막힌다", async () => {
    await signUp("lock@test.kr", "pw-12345678", "L");
    for (let i = 0; i < 5; i++) expect(await logIn("lock@test.kr", "wrong", "1.1.1.1")).toBeNull();
    await expect(logIn("lock@test.kr", "pw-12345678", "1.1.1.1")).rejects.toThrow(/너무 많아요/);
  });
});

describe("AI 상담봇", () => {
  it("필수 정보 없이 켤 수 없고, 꺼진 가게 링크는 안 열린다", async () => {
    const s = await signUp("cs0@test.kr", "pw-12345678", "C");
    const st = await getCsSettings(s);
    expect(await shopBySlug(st.public_slug)).toBeNull();
    await expect(saveCsSettings(s, { enabled: true, store_name: "", shipping_info: "", return_policy: "", hours: "", extra_faq: "" })).rejects.toThrow(/배송 안내/);
  });

  it("AI 답은 크레딧을 안 쓰고, 주문 조회는 연락처 끝 4자리가 맞을 때만, 넘기면 셀러에게 간다", async () => {
    const { s } = await setup("cs1@test.kr");
    await saveCsSettings(s, { enabled: true, store_name: "협이상회", shipping_info: "2~3일", return_policy: "7일 이내", hours: "평일 10~18", extra_faq: "" });
    const shop = (await shopBySlug((await getCsSettings(s)).public_slug))!;
    expect(shop.seller_id).toBe(s);
    await createTestOrder(s);
    const sn = (await listOrders(s))[0].temu_order_sn;

    const token = await customerSays(s, undefined, "배송 얼마나 걸려요?");
    expect(token).toBeTruthy();
    expect(await withSeller(s, (tx) => balance(tx, s))).toBe(SIGNUP_BONUS_CREDITS);

    await customerSays(s, token, `주문 ${sn} 어디쯤 왔나요? 연락처 끝 9999`);
    let conv = (await visitorConversation(s, token))!;
    expect(conv.messages.at(-1)!.body).toContain("맞지 않아");
    await customerSays(s, token, `${sn} 5678`);
    conv = (await visitorConversation(s, token))!;
    expect(conv.messages.at(-1)!.body).toContain("주문 확인 중");
    expect(conv.messages.at(-1)!.body).not.toContain("김테스트");

    await customerSays(s, token, "환불해 주세요");
    conv = (await visitorConversation(s, token))!;
    expect(conv.status).toBe("handoff");
    const [c] = await listConversations(s);
    expect(c).toMatchObject({ status: "handoff", handoff_reason: "환불 요청", seller_unread: true });

    // 넘어간 뒤 고객 말엔 봇이 답하지 않고, 셀러가 답한다
    const bots = conv.messages.filter((m) => m.role === "bot").length;
    await customerSays(s, token, "언제 답 와요?");
    expect((await visitorConversation(s, token))!.messages.filter((m) => m.role === "bot")).toHaveLength(bots);
    expect(await withSeller(s, (tx) => balance(tx, s))).toBe(SIGNUP_BONUS_CREDITS);
    await sellerReply(s, c.id, "내일 환불해 드릴게요", true);
    conv = (await visitorConversation(s, token))!;
    expect(conv.messages.at(-1)).toMatchObject({ role: "seller", body: "내일 환불해 드릴게요" });
    expect(conv.status).toBe("closed");
  });

  it("한 달 답 횟수는 지금 요금제를 따르고, 기간이 끝난 셀러는 무료 횟수로 센다", async () => {
    const { s } = await setup("cs3@test.kr");
    await saveCsSettings(s, { enabled: true, store_name: "가게", shipping_info: "2~3일", return_policy: "7일 이내", hours: "", extra_faq: "" });
    const token = await customerSays(s, undefined, "배송 얼마나 걸려요?");
    const [c] = await listConversations(s);
    await customerSays(s, undefined, "다른 고객이에요"); // 답 기록은 다른 대화에 쌓는다(대화마다 한 시간 60개 제한)
    const other = (await listConversations(s)).find((x) => x.id !== c.id)!;
    const used = (n: number) => withSeller(s, async (tx) => {
      await tx`delete from cs_messages`;
      await tx`update cs_conversations set status = 'bot', handoff_reason = null`;
      await tx`insert into cs_messages (seller_id, conversation_id, role, body) select ${s}, ${other.id}, 'bot', '답' from generate_series(1, ${n}::int)`;
    });
    const ask = async (plan: string, until: string | null, n: number) => {
      await sql`update sellers set plan = ${plan}, plan_until = ${until}::timestamptz where id = ${s}`;
      await used(n);
      await customerSays(s, token, "배송 얼마나 걸려요?");
      return (await listConversations(s)).find((x) => x.id === c.id)!.handoff_reason;
    };
    for (const [plan, n] of [["free", 50], ["standard", 500], ["pro", 2000]] as const) {
      expect(await ask(plan, null, n - 1), plan).toBeNull();
      expect(await ask(plan, null, n), plan).toBe(`이번 달 AI 상담 ${n.toLocaleString("ko-KR")}번을 다 씀`);
    }
    expect(await ask("pro", "2026-01-01", 50)).toBe("이번 달 AI 상담 50번을 다 씀");
  });

  it("다른 셀러는 대화를 못 본다", async () => {
    const other = await signUp("cs2@test.kr", "pw-12345678", "O");
    expect(await listConversations(other)).toHaveLength(0);
  });
});
