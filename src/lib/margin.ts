type M = { price: number; cost: number; ship: number; fee: number; ad: number; want: number };

/** 한 개 팔아 남는 돈: 판매가 - 수수료 - 광고비 - 공급가 - 배송비 */
export const profitOf = (m: M) => m.price * (1 - (m.fee + m.ad) / 100) - m.cost - m.ship;

/** 원하는 마진율이 남는 판매가(100원 단위로 올림). 어떤 값에도 안 되면 null. */
export function priceFor(m: M) {
  const rest = 1 - (m.fee + m.ad + m.want) / 100;
  return rest > 0.001 ? Math.ceil((m.cost + m.ship) / rest / 100) * 100 : null;
}
