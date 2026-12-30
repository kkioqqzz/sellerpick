import { withSeller } from "./db";
import { PLATFORMS, type Platform } from "./market-base";

// 정산 어림: 판매 금액 - 판매처 수수료 - 공급처에 낸 돈(배송비 포함). 광고비와 세금은 들어 있지 않다.
export const DEFAULT_FEE = 10; // 셀러가 고치기 전 수수료율(%). 판매처·카테고리마다 달라 어림값일 뿐이다

export type SettleRow = {
  day: string; market: string; sale_krw: number | null; fee_krw: number | null; list_krw: number | null; cost_krw: number | null;
  returned: boolean; back_krw: number;
};
export type Totals = { orders: number; sale: number; fee: number; cost: number; profit: number; guessed: number; unknown: number };

/** 주문 한 줄의 돈. 반품이 끝난 주문은 매출이 없고, 공급처에서 돌려받은 만큼만 매입이 줄어든다. */
export function lineOf(r: SettleRow, pct: number) {
  const sale = r.returned ? 0 : r.sale_krw ?? r.list_krw ?? 0;
  const fee = r.returned ? 0 : r.fee_krw ?? Math.round((sale * pct) / 100);
  const cost = (r.cost_krw ?? 0) - r.back_krw;
  return { sale, fee, cost, profit: sale - fee - cost, guessed: !r.returned && r.sale_krw == null, unknown: r.cost_krw == null || r.cost_krw === 0 || (!r.returned && !sale) };
}

export function sum(rows: SettleRow[], fees: Record<string, number>): Totals {
  const t: Totals = { orders: 0, sale: 0, fee: 0, cost: 0, profit: 0, guessed: 0, unknown: 0 };
  for (const r of rows) {
    const x = lineOf(r, fees[r.market] ?? DEFAULT_FEE);
    t.orders++; t.sale += x.sale; t.fee += x.fee; t.cost += x.cost; t.profit += x.profit;
    t.guessed += +x.guessed; t.unknown += +x.unknown;
  }
  return t;
}

/** from 이상 to 미만(한국 날짜)에 들어온 실제 주문. 취소된 주문은 뺀다. */
export async function settleRows(sellerId: string, from: string, to: string): Promise<SettleRow[]> {
  const rows = await withSeller(sellerId, (tx) => tx<(Omit<SettleRow, "market"> & { platform: Platform; mall: string | null })[]>`
    select to_char(o.ordered_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') as day, o.platform, o.market_ref->>'mall' as mall, o.sale_krw, o.fee_krw,
      p.price_krw * o.quantity as list_krw, coalesce(po.cost_krw, p.cost_krw * o.quantity) as cost_krw,
      (o.claim_kind in ('return', 'cancel') and o.claim_done_at is not null) is true as returned,
      coalesce((select amount_krw from supplier_claims c where c.po_id = po.id), 0) as back_krw
    from orders o left join purchase_orders po on po.order_id = o.id left join products p on p.id = o.product_id
    where not o.is_test and o.status <> 'canceled'
      and o.ordered_at >= ${from}::date::timestamp at time zone 'Asia/Seoul' and o.ordered_at < ${to}::date::timestamp at time zone 'Asia/Seoul'`);
  return rows.map(({ platform, mall, ...r }) => ({ ...r, market: mall ?? PLATFORMS[platform] }));
}

export const marketFees = async (sellerId: string): Promise<Record<string, number>> =>
  Object.fromEntries((await withSeller(sellerId, (tx) => tx`select market, pct::float8 as pct from market_fees`)).map((r) => [r.market, r.pct]));

export async function saveFee(sellerId: string, market: string, pct: number) {
  if (!market || !Number.isFinite(pct) || pct < 0 || pct > 50) throw new Error("수수료율은 0~50%로 적어 주세요");
  await withSeller(sellerId, (tx) => tx`
    insert into market_fees (seller_id, market, pct) values (${sellerId}, ${market.slice(0, 60)}, ${pct})
    on conflict (seller_id, market) do update set pct = excluded.pct`);
}

const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);

/** 홈의 순이익 타일: 오늘 합계와 최근 7일 하루 순이익. */
export async function recentProfit(sellerId: string, today: string) {
  const from = addDays(today, -6);
  const [rows, fees] = await Promise.all([settleRows(sellerId, from, addDays(today, 1)), marketFees(sellerId)]);
  const days = Array.from({ length: 7 }, (_, i) => { const day = addDays(from, i); return { day, ...sum(rows.filter((r) => r.day === day), fees) }; });
  return { today: days[6], yesterday: days[5], days };
}
