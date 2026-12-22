-- SNS 마케터: 전용 링크 → 가입 기록 → 입금 → 달마다 정산.
-- 셀러 권한(sellerpick_app)에는 아무 표도 열어 주지 않는다. 마케터·운영자 화면만 쓴다.
create table marketers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null unique check (code ~ '^[a-z0-9-]{3,20}$'), -- 링크 끝 글자 = 추천 코드 = 로그인 아이디
  fixed_rate integer check (fixed_rate between 1 and 50),       -- null 이면 결제 셀러 수에 따른 기본 단계
  discount_pct integer not null default 10 check (discount_pct between 0 and 50), -- 이 링크·코드로 가입한 셀러의 첫 요금제 결제 할인
  active boolean not null default true,
  password_hash text,
  setup_token_hash text unique,                                  -- 비밀번호 정하는 링크(한 번만)
  setup_expires_at timestamptz,
  bank_enc text,                                                 -- 은행·계좌·예금주(암호화)
  created_at timestamptz not null default now()
);

create table marketer_sessions (
  token_hash text primary key,
  marketer_id uuid not null references marketers on delete cascade,
  expires_at timestamptz not null
);

create table marketer_clicks (
  id bigserial primary key,
  marketer_id uuid not null references marketers on delete cascade,
  source text not null default 'etc',
  created_at timestamptz not null default now()
);
create index on marketer_clicks (marketer_id, created_at);

-- 셀러 한 명은 마케터 한 명에게만 잡힌다. 셀러가 탈퇴해도 정산 기록이 남아야 해서 seller_id 에 외래 키를 걸지 않는다.
create table marketer_signups (
  seller_id uuid primary key,
  marketer_id uuid not null references marketers,
  source text not null default 'etc',
  discount_pct integer not null default 0,                      -- 가입할 때 약속한 할인율(나중에 마케터 할인율을 바꿔도 그대로)
  excluded boolean not null default false,                       -- 본인·가족 계정, 거짓 가입
  created_at timestamptz not null default now()
);
create index on marketer_signups (marketer_id, created_at);

-- 운영자가 확인한 입금과 환불(음수). 모든 셀러의 입금을 적고, 마케터 몫은 정산 때 가려낸다.
create table payments (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null,
  kind text not null check (kind in ('plan', 'credit')),
  amount_krw integer not null check (amount_krw <> 0),           -- 부가세 포함
  net_krw integer not null,                                      -- 부가세 뺀 금액(수수료 기준)
  refund_of uuid references payments,
  paid_on date not null,
  settle_month date not null,                                    -- 어느 달 정산에 들어가는지(그 달 1일)
  clawback_rate integer,                                         -- 이미 정산한 결제를 환불할 때, 그때 준 수수료율
  created_at timestamptz not null default now(),
  check ((refund_of is null) = (amount_krw > 0))
);
create index on payments (settle_month);
create index on payments (seller_id, paid_on);
create index on payments (refund_of);

create table marketer_months (                                   -- 확정한 달
  month date primary key,
  closed_at timestamptz not null default now()
);

create table marketer_settlements (
  marketer_id uuid not null references marketers,
  month date not null references marketer_months,
  sellers integer not null,
  net_krw bigint not null,
  rate integer not null,
  fee_krw bigint not null,                                       -- 순매출 × 수수료율 − 돌려받을 수수료
  carried_krw bigint not null,                                   -- 지난달에서 넘어온 금액
  tax_krw bigint not null,
  payout_krw bigint not null,
  status text not null check (status in ('confirmed', 'paid', 'carried')),
  paid_at timestamptz,
  primary key (marketer_id, month)
);
