import type { Tx } from "./db";
import { PLANS, type PlanId } from "./plans";

export class NotEnoughCredits extends Error {
  constructor(public balance: number, public need: number) {
    super(`크레딧이 부족해요 (잔액 ${balance}, 필요 ${need})`);
  }
}

type Kind = "plan" | "buy" | "bonus" | "refund";

export async function balance(tx: Tx, sellerId: string): Promise<number> {
  const [r] = await tx`select coalesce(sum(delta), 0)::int as b from credit_ledger where seller_id = ${sellerId}`;
  return r.b;
}

const lock = (tx: Tx, sellerId: string) => tx`select pg_advisory_xact_lock(hashtext(${sellerId}))`;

/** 잔액 확인과 차감을 한 번에. 같은 셀러의 동시 차감은 잠금으로 줄을 세운다. 오래 걸리는 일은 settle 할 때까지 '안 끝남'으로 둔다. */
export async function spend(tx: Tx, sellerId: string, amount: number, reason: string, refId?: string, unfinished = false): Promise<string> {
  await lock(tx, sellerId);
  const b = await balance(tx, sellerId);
  if (b < amount) throw new NotEnoughCredits(b, amount);
  const [r] = await tx`
    insert into credit_ledger (seller_id, delta, reason, ref_id, kind, unfinished) values (${sellerId}, ${-amount}, ${reason}, ${refId ?? null}, 'use', ${unfinished}) returning id`;
  return r.id;
}

/** 크레딧을 쓴 일이 끝났다(성공이든, 돌려줬든). 이미 끊긴 일로 보고 돌려줬으면 false. */
export const settle = async (tx: Tx, id: string) => (await tx`update credit_ledger set unfinished = false where id = ${id} and unfinished`).count > 0;

export async function grant(tx: Tx, sellerId: string, amount: number, reason: string, refId?: string, kind: Kind = "bonus") {
  await tx`insert into credit_ledger (seller_id, delta, reason, ref_id, kind) values (${sellerId}, ${amount}, ${reason}, ${refId ?? null}, ${kind})`;
}

/**
 * 요금제 크레딧을 넣는다. 유료는 결제한 날부터 한 달마다, 무료는 매달 1일(한국 시간)부터. 잔액을 보여 주거나 쓰기 전에 부른다.
 * - 이번 기간 처음이면: 지난번 요금제 크레딧 중 안 쓴 것을 없애고(expire), 이번 것을 넣는다.
 * - 중간에 요금제를 올리면: 이번 기간에 이미 받은 것과의 차이만 더 넣는다. 내리면 그대로 둔다.
 * - 남은 기간이 한 달이 안 되면(요금제를 바꿔 날짜로 옮긴 경우) 남은 날만큼만 넣는다.
 * 쓸 때는 요금제 크레딧부터 쓴다고 보므로, 남은 요금제 크레딧 = 받은 것 - 그 뒤에 쓴 것(환불 빼고), 잔액보다 많을 수 없다.
 */
export async function monthlyTopUp(tx: Tx, sellerId: string, plan: PlanId) {
  await lock(tx, sellerId);
  const [paid] = plan === "free" ? [] : await tx`
    select t.start, least(1, extract(epoch from p.plan_until - t.start) / 86400 / 28)::float8 as share from my_plan_period() p,
      lateral (select max(p.credit_from + make_interval(months => k)) as start from generate_series(0, 240) k where p.credit_from + make_interval(months => k) <= now()) t`;
  const [m] = await tx`select
      coalesce(sum(delta) filter (where kind = 'plan' and created_at >= coalesce(${paid?.start ?? null}::timestamptz, date_trunc('month', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul')), 0)::int as this_month
    from credit_ledger where seller_id = ${sellerId}`;
  const want = Math.floor(PLANS[plan].monthlyCredits * (paid?.start ? paid.share ?? 1 : 1));
  if (m.this_month === 0) {
    const [old] = await tx`
      with since as (select coalesce(max(id), 0) as id from credit_ledger where seller_id = ${sellerId} and kind = 'expire'),
           p as (select min(id) as first_id, coalesce(sum(delta), 0)::int as granted from credit_ledger
                 where seller_id = ${sellerId} and kind = 'plan' and id > (select id from since))
      select p.granted, p.first_id,
        (select coalesce(-sum(delta), 0)::int from credit_ledger where seller_id = ${sellerId} and kind in ('use', 'refund') and id > p.first_id) as used
      from p`;
    if (old.first_id) {
      const left = Math.max(0, Math.min(old.granted - old.used, await balance(tx, sellerId)));
      await tx`insert into credit_ledger (seller_id, delta, reason, kind) values (${sellerId}, ${-left}, '지난달 요금제 크레딧 정리', 'expire')`;
    }
  }
  if (m.this_month < want) await grant(tx, sellerId, want - m.this_month, `${PLANS[plan].name} 이번 달 크레딧`, undefined, "plan");
}
