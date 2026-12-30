import { sql, withSeller } from "./db";
import { adminGrantCredits, adminSetPlan } from "./admin";
import { sendMail } from "./mailer";
import { discounted, firstDiscount, withPayment } from "./payouts";
import { CREDIT_WON, PLANS, type PlanId } from "./plans";

// 셀러가 앱에서 요금제·크레딧을 신청하고 계좌로 보내면, 운영자가 입금을 보고 한 번 눌러 켠다.
export const CREDIT_PACKS = [100, 300, 500];
export const PLAN_MONTHS = [1, 3, 6, 12];

export type BillingRequest = {
  id: string; seller_id: string; kind: "plan" | "credit"; plan: Exclude<PlanId, "free"> | null; months: number | null; credits: number | null;
  amount_krw: number; depositor: string; created_at: Date;
};
export type BillingAsk = { kind: "plan"; plan: string; months: number } | { kind: "credit"; credits: number };

export const askLabel = (r: Pick<BillingRequest, "plan" | "months" | "credits">) =>
  r.plan ? `${PLANS[r.plan].name} ${r.months}개월` : `크레딧 ${r.credits}`;

/** 첫 결제 할인은 한 달 치에만. */
export const planPrice = (plan: Exclude<PlanId, "free">, months: number, off: number) =>
  discounted(PLANS[plan].priceKrw, off) + PLANS[plan].priceKrw * (months - 1);

export const openRequest = async (sellerId: string) =>
  (await withSeller(sellerId, (tx) => tx<BillingRequest[]>`select * from billing_requests where status = 'open'`))[0] ?? null;

/** 신청을 넣는다. 기다리던 신청이 있으면 새 것으로 바꾼다. 금액은 화면 값을 믿지 않고 여기서 계산한다. */
export async function requestBilling(sellerId: string, ask: BillingAsk, depositor: string) {
  if (!process.env.BANK_ACCOUNT) throw new Error("입금 계좌를 준비하고 있어요. 조금 뒤에 다시 신청해 주세요");
  depositor = depositor.slice(0, 30);
  if (!depositor) throw new Error("입금자 이름을 적어 주세요");
  let row: Pick<BillingRequest, "kind" | "plan" | "months" | "credits" | "amount_krw">;
  if (ask.kind === "plan") {
    if (ask.plan !== "standard" && ask.plan !== "pro") throw new Error("요금제를 골라 주세요");
    if (!PLAN_MONTHS.includes(ask.months)) throw new Error("기간을 골라 주세요");
    row = { kind: "plan", plan: ask.plan, months: ask.months, credits: null, amount_krw: planPrice(ask.plan, ask.months, await firstDiscount(sellerId)) };
  } else {
    if (!CREDIT_PACKS.includes(ask.credits)) throw new Error("충전할 크레딧을 골라 주세요");
    row = { kind: "credit", plan: null, months: null, credits: ask.credits, amount_krw: ask.credits * CREDIT_WON };
  }
  await withSeller(sellerId, async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${"billing:" + sellerId}))`;
    await tx`update billing_requests set status = 'canceled', done_at = now() where status = 'open'`;
    await tx`insert into billing_requests ${tx({ ...row, seller_id: sellerId, depositor })}`;
  });
  const admins = (process.env.ADMIN_EMAILS ?? "").split(",").map((e) => e.trim()).filter(Boolean).join(", ");
  if (admins) await sendMail({
    to: admins, subject: `[셀러픽] 입금 확인 요청 ${row.amount_krw.toLocaleString("ko-KR")}원`,
    text: `${askLabel(row)} 신청이 들어왔어요. 입금자 ${depositor}\n통장을 확인한 뒤 아래에서 눌러 주세요.\n${process.env.APP_URL ?? ""}/admin`,
  }).catch((e) => console.error("입금 신청 메일 실패", e));
}

export const cancelRequest = (sellerId: string) =>
  withSeller(sellerId, (tx) => tx`update billing_requests set status = 'canceled', done_at = now() where status = 'open'`);

/** 운영자: 기다리는 신청 전체. */
export const openRequests = () => sql<(BillingRequest & { name: string; email: string })[]>`
  select b.*, s.name, s.email from billing_requests b join sellers s on s.id = b.seller_id where b.status = 'open' order by b.created_at`;

/** 운영자가 입금을 확인했다. 신청을 먼저 닫아서 두 번 눌러도 한 번만 켜지고, 실패하면 다시 연다. */
export async function confirmRequest(id: string) {
  const [r] = await sql<BillingRequest[]>`update billing_requests set status = 'done', done_at = now() where id = ${id} and status = 'open' returning *`;
  if (!r) throw new Error("이미 처리했거나 셀러가 바꾼 신청이에요. 화면을 새로 열어 주세요");
  try {
    await withPayment(r.seller_id, r.kind, r.amount_krw, () =>
      r.plan ? adminSetPlan(r.seller_id, r.plan, r.months!) : adminGrantCredits(r.seller_id, r.credits!, "크레딧 충전"));
  } catch (e) {
    await sql`update billing_requests set status = 'open', done_at = null where id = ${id}`.catch(() => {}); // 그새 새 신청이 있으면 그대로 둔다
    throw e;
  }
  const [s] = await sql`select email from sellers where id = ${r.seller_id}`;
  await sendMail({ to: s.email, subject: "[셀러픽] 입금을 확인했어요", text: `${askLabel(r)}이(가) 바로 적용됐어요. 고마워요.\n${process.env.APP_URL ?? ""}` })
    .catch((e) => console.error("입금 확인 메일 실패", e));
}
export const rejectRequest = (id: string) => sql`update billing_requests set status = 'canceled', done_at = now() where id = ${id} and status = 'open'`;
