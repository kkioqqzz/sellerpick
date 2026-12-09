# 셀러픽

테무 위탁판매 셀러를 위한 자동화 플랫폼. 한 시스템에서 요금제로 기능을 켜고 끈다.

| 단계 | 기능 | 상태 |
|---|---|---|
| 1 | 공급사 상품 가져오기 → AI 상세페이지 → 테무 업로드, 크레딧 | 구현 |
| 2 | 테무 주문 수집 → 공급사 발주(승인) → 송장 → 테무 등록 → 지급액 계산 | 구현 |
| 3 | 자동 발주·자동 지급, 지급 실패·중복 관리 | 그다음 |

## 구조

- Next.js(App Router) 한 앱에 화면과 서버 액션. 핵심 로직은 `src/lib/`.
- PostgreSQL. 셀러 데이터 표는 `seller_id` + 행 수준 보안(RLS). 모든 셀러 쿼리는 `withSeller()` 안에서 앱 권한으로 실행돼, 조건을 빠뜨려도 남의 데이터는 안 보인다.
- 크레딧은 원장(`credit_ledger`) 합계. 상세페이지 생성 전에 차감, 실패하면 환불.
- 상세페이지는 Claude API(구조화 출력)로 만든다. `src/lib/detail-page.ts`
- 테무는 파트너 API `temu.local.goods.v3.add`. 셀러가 토큰을 넣고 테스트 모드를 끄기 전까지는 실제 호출 없이 테스트 모드로 등록된다. `src/lib/temu.ts`

## 2단계 흐름

- 주문: `/orders`. 테무 연결 후엔 "테무 주문 불러오기"(또는 `/api/cron/sync-orders` 정기 실행), 연결 전엔 "테스트 주문 만들기".
- 고객 이름·연락처·주소는 암호화해서 저장하고 화면엔 가린 값만 보여 준다. 공급사 전용 링크와 발주서에서만 푼다.
- 발주: 승인하면 주문당 발주 하나(`purchase_orders.order_id` 유일)라 두 번 눌러도 한 번만 나간다. 테무에서 직접 처리한 주문은 "직접 처리함"으로 빼면 다시 발주되지 않는다.
- 공급사 연결 방식: 전용 링크(로그인 없이 발주 보고 송장 입력), 이메일 발주서(SMTP 설정 시 CSV 첨부 메일 + 링크), API 도매몰(아직 전용 링크로 동작).
- 송장이 들어오면 바로 테무에 등록(`bg.logistics.shipment.v2.confirm`), 실패하면 주문 화면에서 다시 시도.
- 지급: 송장을 받은 발주의 공급가 합계를 공급사 화면에서 보고, 이체 후 "지급 완료로 표시".

## 실행

```bash
cp .env.example .env   # DATABASE_URL, APP_SECRET_KEY(openssl rand -hex 32), ANTHROPIC_API_KEY
npm install
npm run db:migrate
npm run dev
```

테스트(로컬 PostgreSQL의 `sellerpick_test` DB를 매번 비우고 씀, `TEST_DATABASE_URL`로 바꿀 수 있음):

```bash
npm test
```

크레딧 충전은 계좌이체 확인 후 운영자가 직접 넣는다(관리자 화면은 아직 없음):

```sql
insert into credit_ledger (seller_id, delta, reason)
select id, 10, '계좌이체 충전' from sellers where email = 'seller@example.com';
```
