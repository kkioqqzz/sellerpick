import { sql, type Tx } from "./db";
import { MARKETER } from "./plans";
import type { Source } from "./marketers";

// 입금 기록과 마케터 정산. 수수료는 언제나 부가세를 뺀 금액(net_krw) 기준이다.

/** 부가세 포함 금액에서 부가세를 뺀 금액(원 단위 버림). 39,000 → 35,454 */
export const netOf = (won: number) => Math.sign(won) * Math.floor((Math.abs(won) * 10) / 11);
export const rateFor = (sellers: number, fixed: number | null = null) =>
  fixed ?? MARKETER.tiers.find((t) => sellers >= t.from)?.rate ?? MARKETER.tiers.at(-1)!.rate;
/** 원천징수 세금: 소득세와 지방소득세(소득세의 10%)를 각각 10원 미만 버림. */
export const taxOf = (won: number) => {
  const income = Math.floor(Math.round(won * MARKETER.taxRate * 100) / 1000) * 10;
  return income + Math.floor(income / 100) * 10;
};

/** 할인된 요금(10원 미만 버림). 39,000원 10% → 35,100원 */
export const discounted = (won: number, pct: number) => Math.floor((won * (100 - pct)) / 1000) * 10;
/** 지금 받을 수 있는 첫 결제 할인율. 요금제를 한 번이라도 결제했거나(전액 환불은 빼고) 정산에서 뺀 계정이면 0. */
export const discountOf = (sellerId: ReturnType<typeof sql>) => sql`coalesce((
  select g.discount_pct from marketer_signups g where g.seller_id = ${sellerId} and not g.excluded and not exists (
    select 1 from payments p where p.seller_id = g.seller_id and p.kind = 'plan' and p.refund_of is null
      and p.amount_krw + coalesce((select sum(r.amount_krw) from payments r where r.refund_of = p.id), 0) > 0)), 0)`;
export const firstDiscount = async (sellerId: string): Promise<number> =>
  (await sql`select ${discountOf(sql`${sellerId}::uuid`)} as pct`)[0].pct;

/** 한국 날짜 YYYY-MM-DD */
export const today = (d = new Date()) => d.toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
export const isMonth = (m: unknown): m is string => typeof m === "string" && /^20\d\d-(0[1-9]|1[0-2])$/.test(m);
export const addMonth = (m: string, n: number) => {
  const [y, mo] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7);
};

// 입금 기록과 정산 확정이 겹쳐 돈이 어느 달에도 안 들어가는 일을 막는다.
const lock = (tx: Tx) => tx`select pg_advisory_xact_lock(hashtext('marketer-payouts'))`;

const lastClosed = async (tx: Tx) => {
  const [r] = await tx`select to_char(max(month), 'YYYY-MM') as m from marketer_months`;
  return r.m as string | null;
};
/** 그 날짜의 돈이 들어갈 정산 달. 이미 확정한 달이면 그다음 달로 넘긴다. */
const openMonth = (date: string, closed: string | null) => {
  const m = date.slice(0, 7);
  return `${closed && m <= closed ? addMonth(closed, 1) : m}-01`;
};

export async function recordPayment(sellerId: string, kind: "plan" | "credit", won: number, paidOn = today()): Promise<string> {
  if (!Number.isInteger(won) || won < 100 || won > 100_000_000) throw new Error("입금액을 확인해 주세요");
  if (!/^20\d\d-\d\d-\d\d$/.test(paidOn) || Number.isNaN(Date.parse(paidOn)) || paidOn > today()) throw new Error("입금일을 확인해 주세요");
  return sql.begin(async (tx) => {
    await lock(tx);
    const [dup] = await tx`
      select 1 from payments where seller_id = ${sellerId} and kind = ${kind} and amount_krw = ${won} and paid_on = ${paidOn} and created_at > now() - interval '1 minute'`;
    if (dup) throw new Error("같은 입금을 방금 기록했어요. 입금 내역을 확인해 주세요");
    const [p] = await tx`
      insert into payments (seller_id, kind, amount_krw, net_krw, paid_on, settle_month)
      values (${sellerId}, ${kind}, ${won}, ${netOf(won)}, ${paidOn}, ${openMonth(paidOn, await lastClosed(tx))}) returning id`;
    return p.id as string;
  }) as Promise<string>;
}

/** 입금을 적고 fn(요금제 켜기·크레딧 넣기)을 한다. fn 이 실패하면 입금 기록도 지운다. won 이 null 이면 기록 없이 fn 만. */
export async function withPayment(sellerId: string, kind: "plan" | "credit", won: number | null, fn: () => Promise<void>) {
  const id = won == null ? null : await recordPayment(sellerId, kind, won);
  try {
    await fn();
  } catch (e) {
    if (id) await sql`delete from payments where id = ${id}`;
    throw e;
  }
}

/**
 * 환불. 아직 정산 전이면 그 결제가 든 달에서 빠지고, 이미 정산했으면 다음 정산에서 그때 준 수수료율만큼 뺀다.
 * 실제 돈을 돌려주는 것과 요금제·크레딧을 되돌리는 건 운영자가 따로 한다.
 */
export async function refundPayment(paymentId: string, won: number) {
  await sql.begin(async (tx) => {
    await lock(tx);
    const [p] = await tx`
      select p.*, to_char(p.settle_month, 'YYYY-MM') as sm,
        p.amount_krw + coalesce((select sum(amount_krw) from payments r where r.refund_of = p.id), 0)::int as left_krw,
        p.net_krw + coalesce((select sum(net_krw) from payments r where r.refund_of = p.id), 0)::int as left_net
      from payments p where p.id = ${paymentId} and p.refund_of is null`;
    if (!p) throw new Error("입금 기록을 찾을 수 없어요");
    if (!Number.isInteger(won) || won < 1 || won > p.left_krw) throw new Error(`환불은 남은 ${p.left_krw.toLocaleString("ko-KR")}원까지예요`);
    const closed = await lastClosed(tx);
    const settled = closed != null && p.sm <= closed;
    const [s] = settled
      ? await tx`
          select st.rate from marketer_settlements st join marketer_signups g on g.marketer_id = st.marketer_id
          where g.seller_id = ${p.seller_id} and st.month = ${p.settle_month}`
      : [];
    // 끝까지 환불하면 남은 순매출을 그대로 빼서 1원도 안 남긴다.
    const net = won === p.left_krw ? p.left_net : netOf(won);
    await tx`
      insert into payments (seller_id, kind, amount_krw, net_krw, refund_of, paid_on, settle_month, clawback_rate)
      values (${p.seller_id}, ${p.kind}, ${-won}, ${-net}, ${p.id}, ${today()},
        ${settled ? openMonth(today(), closed) : `${p.sm}-01`}, ${s?.rate ?? null})`;
  });
}

export const recentPayments = () => sql<{ id: string; kind: "plan" | "credit"; amount_krw: number; refunded: number; paid_on: string; seller: string | null; marketer: string | null }[]>`
  select p.id, p.kind, p.amount_krw, to_char(p.paid_on, 'YYYY-MM-DD') as paid_on, s.name as seller, m.name as marketer,
    -coalesce((select sum(amount_krw) from payments r where r.refund_of = p.id), 0)::int as refunded
  from payments p left join sellers s on s.id = p.seller_id
    left join marketer_signups g on g.seller_id = p.seller_id and not g.excluded left join marketers m on m.id = g.marketer_id
  where p.refund_of is null order by p.paid_on desc, p.created_at desc limit 200`;

// 마케터 몫으로 치는 입금: 제외 안 한 가입, 첫 결제부터 12개월 안(환불은 원래 결제일로 따진다).
const eligible = (month: string) => sql`
  select p.seller_id, p.net_krw, p.clawback_rate, g.marketer_id, g.source
  from payments p join marketer_signups g on g.seller_id = p.seller_id and not g.excluded
    left join payments o on o.id = p.refund_of
  where p.settle_month = ${`${month}-01`}
    and coalesce(o.paid_on, p.paid_on) < (select min(f.paid_on) from payments f where f.seller_id = p.seller_id and f.refund_of is null)
      + make_interval(months => ${MARKETER.months})`;

export type MonthRow = {
  id: string; name: string; code: string; active: boolean; fixed_rate: number | null; bank_enc: string | null;
  clicks: number; signups: number; sellers: number; net: number; rate: number; fee: number; carried: number; total: number;
};

/** 한 달 성과와 예상 수익금. 화면과 정산 확정이 같은 계산을 쓴다. */
export async function monthRows(month: string, only?: string, db: Tx | typeof sql = sql): Promise<MonthRow[]> {
  const rows = await db<(Omit<MonthRow, "rate" | "fee" | "total"> & { clawback: number })[]>`
    with e as (${eligible(month)}),
      per_seller as (select marketer_id, seller_id, sum(net_krw) as net from e where clawback_rate is null group by 1, 2)
    select m.id, m.name, m.code, m.active, m.fixed_rate, m.bank_enc,
      (select count(*) from marketer_clicks c where c.marketer_id = m.id and to_char(c.created_at at time zone 'Asia/Seoul', 'YYYY-MM') = ${month})::int as clicks,
      (select count(*) from marketer_signups g where g.marketer_id = m.id and not g.excluded and to_char(g.created_at at time zone 'Asia/Seoul', 'YYYY-MM') = ${month})::int as signups,
      (select count(*) from per_seller x where x.marketer_id = m.id and x.net > 0)::int as sellers,
      (select coalesce(sum(x.net), 0) from per_seller x where x.marketer_id = m.id)::float8 as net,
      (select coalesce(sum(floor(-e.net_krw * e.clawback_rate / 100.0)), 0) from e where e.marketer_id = m.id and e.clawback_rate is not null)::float8 as clawback,
      coalesce((select case when s.status = 'carried' then s.fee_krw + s.carried_krw else 0 end from marketer_settlements s
        where s.marketer_id = m.id and s.month < ${`${month}-01`} order by s.month desc limit 1), 0)::float8 as carried
    from marketers m ${only ? sql`where m.id = ${only}` : sql``} order by net desc, m.created_at`;
  return rows.map(({ clawback, ...r }) => {
    const rate = rateFor(r.sellers, r.fixed_rate);
    const fee = Math.floor((r.net * rate) / 100) - clawback;
    return { ...r, rate, fee, total: fee + r.carried };
  });
}

export const sourceStats = (marketerId: string, month: string) => sql<{ source: Source; clicks: number; signups: number; sellers: number }[]>`
  with e as (${eligible(month)}),
    a as (
      select source, count(*) as clicks, 0 as signups, 0 as sellers from marketer_clicks
        where marketer_id = ${marketerId} and to_char(created_at at time zone 'Asia/Seoul', 'YYYY-MM') = ${month} group by 1
      union all
      select source, 0, count(*), 0 from marketer_signups
        where marketer_id = ${marketerId} and not excluded and to_char(created_at at time zone 'Asia/Seoul', 'YYYY-MM') = ${month} group by 1
      union all
      select source, 0, 0, count(*) from (
        select source, seller_id from e where marketer_id = ${marketerId} and clawback_rate is null group by 1, 2 having sum(net_krw) > 0) x group by 1)
  select source, sum(clicks)::int as clicks, sum(signups)::int as signups, sum(sellers)::int as sellers
  from a group by 1 order by sellers desc, signups desc, clicks desc`;

/** 정산 확정: 다음 달 15일부터, 앞 달부터 차례로. 확정한 금액은 바뀌지 않는다. */
export async function closeMonth(month: string, now = today()) {
  if (!isMonth(month)) throw new Error("정산할 달을 확인해 주세요");
  const opens = `${addMonth(month, 1)}-${MARKETER.closeDay}`;
  if (now < opens) throw new Error(`환불 확인이 끝나는 ${opens} 부터 확정할 수 있어요`);
  await sql.begin(async (tx) => {
    await lock(tx);
    const closed = await lastClosed(tx);
    if (closed && month <= closed) throw new Error("이미 확정한 달이에요");
    const [early] = await tx`
      select to_char(min(p.settle_month), 'YYYY-MM') as m from payments p join marketer_signups g on g.seller_id = p.seller_id
      where p.settle_month < ${`${month}-01`} and (${closed}::text is null or to_char(p.settle_month, 'YYYY-MM') > ${closed}::text)`;
    if (early.m) throw new Error(`${early.m} 정산부터 확정해 주세요`);
    const rows = await monthRows(month, undefined, tx);
    await tx`insert into marketer_months (month) values (${`${month}-01`})`;
    for (const r of rows) {
      if (!r.net && !r.fee && !r.carried) continue;
      const pay = r.total >= MARKETER.minPayout;
      const tax = pay ? taxOf(r.total) : 0;
      await tx`
        insert into marketer_settlements (marketer_id, month, sellers, net_krw, rate, fee_krw, carried_krw, tax_krw, payout_krw, status)
        values (${r.id}, ${`${month}-01`}, ${r.sellers}, ${r.net}, ${r.rate}, ${r.fee}, ${r.carried}, ${tax}, ${pay ? r.total - tax : 0}, ${pay ? "confirmed" : "carried"})`;
    }
  });
}

export async function markSettlementPaid(marketerId: string, month: string) {
  const r = await sql`
    update marketer_settlements set status = 'paid', paid_at = now()
    where marketer_id = ${marketerId} and month = ${`${month}-01`} and status = 'confirmed'`;
  if (!r.count) throw new Error("이미 지급했거나 지급할 금액이 없어요");
}

export type Settlement = {
  marketer_id: string; name: string; bank_enc: string | null; month: string; sellers: number; net_krw: number; rate: number; fee_krw: number;
  carried_krw: number; tax_krw: number; payout_krw: number; status: "confirmed" | "paid" | "carried"; paid_at: Date | null;
};
export const settlements = (by: { marketerId?: string; month?: string }) => sql<Settlement[]>`
  select s.marketer_id, m.name, m.bank_enc, to_char(s.month, 'YYYY-MM') as month, s.sellers, s.net_krw::float8, s.rate, s.fee_krw::float8,
    s.carried_krw::float8, s.tax_krw::float8, s.payout_krw::float8, s.status, s.paid_at
  from marketer_settlements s join marketers m on m.id = s.marketer_id
  where true ${by.marketerId ? sql`and s.marketer_id = ${by.marketerId}` : sql``} ${by.month ? sql`and s.month = ${`${by.month}-01`}` : sql``}
  order by s.month desc, s.payout_krw desc limit 200`;

export const isClosed = async (month: string) => (await sql`select 1 from marketer_months where month = ${`${month}-01`}`).length > 0;
