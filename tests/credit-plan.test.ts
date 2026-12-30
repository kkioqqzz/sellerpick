import { describe, expect, it } from "vitest";
import { CREDIT_COST, CREDIT_WON, PLANS } from "@/lib/plans";

// 원가 가정(2026-12-17, 실측 아님). Claude: Opus 5.5 $4/$20, Haiku 5.5 $0.10/$0.50 (백만 토큰), 1달러 1,330원.
// 상세페이지 1개 = Opus 호출(사진 5장까지, 생각 중간) + 근거 고침 호출이 절반쯤 → 약 310원(140~760).
// 말로 고치기 1번 = Haiku 호출 → 약 12원(같은 토큰으로 Opus면 230원). AI 상담 답 1번 = Haiku → 약 2원.
// 연출 컷 1장 = 학스필드 nano_banana_3 2K 0.75 크레딧 ≈ $0.05 → 약 70원. 주문 1건 = 서버·메일 약 2원.
const COST = { detailPage: 310, edit: 12, csAnswer: 2, shot: 70, order: 2 };
const EDITS_PER_PAGE = 5; // 보통 셀러가 한 상세페이지를 말로 고치는 횟수(넉넉히)
const SERVER = 1000; // 유료 셀러 1명당 월 서버·DB
const CARD = 0.035; // 카드 수수료
const LIMIT = 0.25; // 상협님 기준: 원가율 최대 25%

/** 원가율 = (원가 + 카드 수수료) ÷ 부가세 뺀 매출 */
const ratio = (cost: number, priceWithVat: number) => (cost + priceWithVat * CARD) / (priceWithVat / 1.1);
const pageCost = COST.detailPage + EDITS_PER_PAGE * COST.edit;
const USE = { standard: { orders: 300, cs: 0 }, pro: { orders: 1000, cs: 1000 } }; // 예시 셀러 한 달

describe("크레딧 원가율", () => {
  it("충전한 크레딧을 어디에 써도 25%를 넘지 않는다", () => {
    expect(ratio(pageCost, CREDIT_COST.detailPage * CREDIT_WON)).toBeLessThanOrEqual(LIMIT);
    expect(ratio(COST.shot, CREDIT_COST.shot * CREDIT_WON)).toBeLessThanOrEqual(LIMIT);
  });

  it("요금제 크레딧을 다 쓰고 예시만큼 주문·상담을 돌려도 25%를 넘지 않는다", () => {
    for (const id of ["standard", "pro"] as const) {
      const p = PLANS[id];
      const cost = (p.monthlyCredits / CREDIT_COST.detailPage) * pageCost + USE[id].orders * COST.order + USE[id].cs * COST.csAnswer + SERVER;
      expect(ratio(cost, p.priceKrw), id).toBeLessThanOrEqual(LIMIT);
    }
  });

  it("숫자가 딱 떨어진다: 요금제 크레딧은 상세페이지 개수로 나눠지고, 요금제가 충전가보다 비싸다(자동화 값)", () => {
    for (const p of Object.values(PLANS)) {
      expect(p.monthlyCredits % CREDIT_COST.detailPage).toBe(0);
      expect(p.priceKrw === 0 || p.priceKrw > p.monthlyCredits * CREDIT_WON).toBe(true);
    }
    for (const p of [PLANS.standard, PLANS.pro]) expect(p.csAnswers * COST.csAnswer).toBeLessThan(p.priceKrw * 0.1); // 상담 한도를 다 써도 매출의 10% 아래
  });
});
