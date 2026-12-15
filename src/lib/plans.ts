// 요금제 = 기능 스위치. 단계(1 상세페이지 → 2 발주 → 3 완전 자동화)를 요금제가 켜고 끈다.
// 가격은 2026-12-08 기획 기준, 크레딧 수치는 예시값(확정 전).
export const PLANS = {
  free: { name: "무료", priceKrw: 0, features: { detailPage: true, orderSync: false, approvalOrder: false, autoOrder: false, autoPay: false } },
  standard: { name: "스탠다드", priceKrw: 14000, features: { detailPage: true, orderSync: true, approvalOrder: true, autoOrder: false, autoPay: false } },
  pro: { name: "프로", priceKrw: 32000, features: { detailPage: true, orderSync: true, approvalOrder: true, autoOrder: true, autoPay: true } },
} as const;

export type PlanId = keyof typeof PLANS;
export type Feature = keyof (typeof PLANS)["free"]["features"];

export const hasFeature = (plan: PlanId, f: Feature) => PLANS[plan].features[f];

export const CREDIT_COST = { detailPage: 1, csAnswer: 1, shot: 1 } as const; // 예시값 (shot: 연출 컷 한 장)
export const SIGNUP_BONUS_CREDITS = 3; // 예시값
