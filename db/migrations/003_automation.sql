-- 3단계: 자동 발주·자동 지급(예치금, 한도), 취소·환급 사후 관리, 연동 상태, 로그인 제한

create table automation_settings (
  seller_id uuid primary key references sellers on delete cascade,
  auto_order boolean not null default false,
  auto_pay boolean not null default false,
  pay_per_order_limit_krw integer not null default 100000 check (pay_per_order_limit_krw >= 0),
  pay_daily_limit_krw integer not null default 500000 check (pay_daily_limit_krw >= 0),
  updated_at timestamptz not null default now()
);

-- 자동 발주·자동 지급은 셀러가 "믿고 맡김"으로 표시한 공급사에만. 처리 결과를 한 번은 본 뒤에 켤 수 있다.
alter table suppliers add column trusted boolean not null default false;

-- 공급사 예치금(선입금). 자동 지급은 여기서 차감한다.
create table supplier_deposits (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers on delete cascade,
  supplier_id uuid not null references suppliers on delete cascade,
  amount_krw integer not null check (amount_krw > 0),
  memo text not null default '',
  created_at timestamptz not null default now()
);

alter table payouts add column method text not null default 'transfer' check (method in ('transfer', 'deposit'));
alter table purchase_orders add column pay_hold_reason text;  -- 자동 지급을 못 한 이유(한도 초과, 예치금 부족 등)

-- 지급 뒤 취소된 발주: 공급사에게 돌려받을 돈. 환급받거나 다음 정산에서 뺀다.
create table supplier_claims (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers on delete cascade,
  supplier_id uuid not null references suppliers on delete cascade,
  po_id uuid not null unique references purchase_orders on delete cascade,
  amount_krw integer not null,
  status text not null default 'open' check (status in ('open', 'refunded', 'offset')),
  resolved_payout_id uuid references payouts,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
alter table orders add column cancel_reason text;

-- 연동 상태: 마지막 성공 시각과 오류
alter table store_connections
  add column last_sync_at timestamptz,
  add column last_sync_error text;

do $$
declare t text;
begin
  foreach t in array array['automation_settings', 'supplier_deposits', 'supplier_claims'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy seller_only on %I
      using (seller_id = current_setting('app.seller_id')::uuid)
      with check (seller_id = current_setting('app.seller_id')::uuid)$p$, t);
    execute format('grant select, insert, update, delete on %I to sellerpick_app', t);
  end loop;
end $$;

-- 로그인 실패 기록(셀러 데이터가 아니라 RLS 없음, 앱 권한 밖에서만 쓴다)
create table login_failures (
  email text not null,
  ip text not null,
  at timestamptz not null default now()
);
create index on login_failures (email, at);
create index on login_failures (ip, at);
