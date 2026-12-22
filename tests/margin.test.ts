import { expect, test } from "vitest";
import { priceFor, profitOf } from "@/lib/margin";

test("마진 계산: 남는 돈과 원하는 마진이 남는 판매가", () => {
  const m = { price: 10000, cost: 5000, ship: 500, fee: 10, ad: 5, want: 20 };
  expect(profitOf(m)).toBe(3000);
  const price = priceFor(m)!;
  expect(profitOf({ ...m, price }) / price).toBeGreaterThanOrEqual(0.2);
  expect(priceFor({ ...m, want: 90 })).toBeNull(); // 어떤 값에 팔아도 안 되는 마진
});
