-- 셀러픽 기본 스키마. 셀러 데이터 표는 모두 seller_id + 행 수준 보안(RLS)으로 분리한다.
create extension if not exists pgcrypto;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'sellerpick_app') then
    create role sellerpick_app nologin;
  end if;
end $$;
grant sellerpick_app to current_user;
grant usage on schema public to sellerpick_app;

create table sellers (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  password_hash text not null,
  name text not null,
  plan text not null default 'free' check (plan in ('free', 'standard', 'pro')),
  created_at timestamptz not null default now()
);

create table sessions (
  token_hash text primary key,
  seller_id uuid not null references sellers on delete cascade,
  expires_at timestamptz not null
);

-- 공급사: 연결 방식 A(API) / B(이메일·엑셀) / C(공급사 전용 링크). 2단계 발주에서 쓴다.
create table suppliers (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers on delete cascade,
  name text not null,
  connect_type text not null check (connect_type in ('api', 'email', 'link')),
  contact_email text,
  created_at timestamptz not null default now()
);

create table products (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers on delete cascade,
  supplier_id uuid references suppliers on delete set null,
  source_url text,
  title text not null,
  price_krw integer check (price_krw >= 0),        -- 테무 판매가
  cost_krw integer check (cost_krw >= 0),          -- 공급가(매입가)
  stock integer not null default 0 check (stock >= 0),
  images jsonb not null default '[]',
  source_text text not null default '',
  detail jsonb,                                    -- AI가 만든 상세페이지(셀러가 고칠 수 있음)
  status text not null default 'draft'
    check (status in ('draft', 'generated', 'uploading', 'uploaded', 'upload_failed')),
  temu_goods_id text,
  temu_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on products (seller_id, created_at desc);

-- 크레딧은 잔액을 따로 두지 않고 원장 합계로 계산한다(충전·차감·환불 기록이 곧 근거).
create table credit_ledger (
  id bigserial primary key,
  seller_id uuid not null references sellers on delete cascade,
  delta integer not null,
  reason text not null,
  ref_id uuid,
  created_at timestamptz not null default now()
);
create index on credit_ledger (seller_id);

-- 판매처 연결. 토큰은 앱 키로 암호화해서 저장한다.
create table store_connections (
  seller_id uuid not null references sellers on delete cascade,
  platform text not null check (platform in ('temu')),
  access_token_enc text,
  cost_template_id text,
  shipment_limit_day integer not null default 2,
  test_mode boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (seller_id, platform)
);

do $$
declare t text;
begin
  foreach t in array array['suppliers', 'products', 'credit_ledger', 'store_connections'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy seller_only on %I
      using (seller_id = current_setting('app.seller_id')::uuid)
      with check (seller_id = current_setting('app.seller_id')::uuid)$p$, t);
    execute format('grant select, insert, update, delete on %I to sellerpick_app', t);
  end loop;
end $$;
grant usage on sequence credit_ledger_id_seq to sellerpick_app;
