// 요금제 = 기능 스위치. 단계(1 상세페이지 → 2 발주 → 3 완전 자동화)를 요금제가 켜고 끈다.
// 크레딧 설계(2026-12-17): 1크레딧 = 100원(부가세 포함). 크레딧은 돈이 드는 AI 작업 두 가지에만 쓴다.
// 말로 고치기·AI 상담 답·주문 처리는 요금제 안에서 무료(고치기는 상품당 MAX_REVISIONS번, 상담은 달마다 CS_MONTHLY_ANSWERS번).
// 가격은 "요금제 크레딧을 다 써도 원가율 25% 이하"로 정했다(2026-12-22 확정: 39,000·79,000). 계산은 tests/credit-plan.test.ts.
export const PLANS = {
  free: { name: "무료", priceKrw: 0, monthlyCredits: 20, features: { detailPage: true, orderSync: false, approvalOrder: false, autoOrder: false, autoPay: false } },
  standard: { name: "스탠다드", priceKrw: 39000, monthlyCredits: 200, features: { detailPage: true, orderSync: true, approvalOrder: true, autoOrder: false, autoPay: false } },
  pro: { name: "프로", priceKrw: 79000, monthlyCredits: 400, features: { detailPage: true, orderSync: true, approvalOrder: true, autoOrder: true, autoPay: true } },
} as const;

export type PlanId = keyof typeof PLANS;
export type Feature = keyof (typeof PLANS)["free"]["features"];

export const hasFeature = (plan: PlanId, f: Feature) => PLANS[plan].features[f];

export const CREDIT_WON = 100; // 충전가: 1크레딧 = 100원, 10,000원 = 100크레딧
export const CREDIT_COST = { detailPage: 20, shot: 4 } as const; // 상세페이지 1개(1·2·3안 함께) 2,000원, 연출 컷 1장 400원
export const SIGNUP_BONUS_CREDITS = CREDIT_COST.detailPage * 2; // 가입 선물 2개분 + 무료 첫 달 1개분 = 첫 달 상세페이지 3개
export const CS_MONTHLY_ANSWERS = 2000; // AI 상담 답 한 달 한도. 넘으면 셀러에게 넘긴다(공개 상담 창 도배 막기).

// 초대 보상. 상세페이지 몇 개 분량인지로 적어 두어 CREDIT_COST가 바뀌어도 가치가 그대로다.
// 친구: 가입 선물 1개분. 초대한 사람: 친구 첫 상세페이지 1개분(한 달 10명까지), 친구 첫 유료 요금제 8개분.
export const INVITE = {
  invitee: CREDIT_COST.detailPage * 1,
  activated: CREDIT_COST.detailPage * 1,
  paid: CREDIT_COST.detailPage * 8,
  monthlyCap: 10,
} as const;

// SNS 마케터 수익 배분(2026-12-22 기획안). 기준은 부가세와 환불을 뺀 순매출이고, 그달에 결제한 셀러 수로 그달 수수료율이 정해진다.
export const MARKETER = {
  tiers: [{ from: 30, rate: 30 }, { from: 10, rate: 25 }, { from: 1, rate: 20 }],
  cookieDays: 30, // 링크를 누르고 이 안에 가입해야 인정
  discount: 30, // 링크·코드로 가입한 셀러의 첫 요금제 결제 할인 %(발급할 때 기본값, 마케터마다 바꿀 수 있음)
  months: 12, // 셀러의 첫 결제부터 나누는 기간
  closeDay: 15, // 다음 달 이날부터 정산 확정(14일까지 환불 확인)
  payDay: 20,
  minPayout: 10_000, // 못 미치면 다음 달로 넘김
  taxRate: 0.02, // 사업소득 원천징수. 2027-01-01 지급분부터 2%(+ 지방세 10% = 2.2%). 첫 정산이 2027년 1월이라 3%는 쓰지 않는다.
} as const;
