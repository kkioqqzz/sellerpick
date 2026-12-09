import type { Tx } from "./db";

export class NotEnoughCredits extends Error {
  constructor(public balance: number, public need: number) {
    super(`크레딧이 부족해요 (잔액 ${balance}, 필요 ${need})`);
  }
}

export async function balance(tx: Tx, sellerId: string): Promise<number> {
  const [r] = await tx`select coalesce(sum(delta), 0)::int as b from credit_ledger where seller_id = ${sellerId}`;
  return r.b;
}

/** 잔액 확인과 차감을 한 번에. 같은 셀러의 동시 차감은 잠금으로 줄을 세운다. */
export async function spend(tx: Tx, sellerId: string, amount: number, reason: string, refId?: string) {
  await tx`select pg_advisory_xact_lock(hashtext(${sellerId}))`;
  const b = await balance(tx, sellerId);
  if (b < amount) throw new NotEnoughCredits(b, amount);
  await tx`insert into credit_ledger (seller_id, delta, reason, ref_id) values (${sellerId}, ${-amount}, ${reason}, ${refId ?? null})`;
}

export async function grant(tx: Tx, sellerId: string, amount: number, reason: string, refId?: string) {
  await tx`insert into credit_ledger (seller_id, delta, reason, ref_id) values (${sellerId}, ${amount}, ${reason}, ${refId ?? null})`;
}
