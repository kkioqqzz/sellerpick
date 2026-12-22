-- 2단계: 테무 주문 수집 → 공급사 발주(승인) → 송장 → 테무 등록 → 공급사 지급
alter table suppliers
  add column link_token_hash text unique,   -- 공급사 전용 링크 조회용
  add column link_token_enc text,           -- 셀러에게 링크를 다시 보여 주기 위해 암호화 보관
  add column memo text not null default '';

create table orders (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers on delete cascade,
  temu_parent_order_sn text not null,
  temu_order_sn text not null,
  temu_goods_id text,
  temu_sku_id text,
  product_id uuid references products on delete set null,
  goods_name text not null,
  spec text not null default '',
  quantity integer not null check (quantity > 0),
  recipient_enc text not null,     -- 이름·연락처·주소(암호화). 공급사 전달 때만 푼다.
  recipient_masked text not null,  -- 화면·로그용 가린 값
  status text not null default 'new' check (status in ('new', 'ordered', 'manual', 'canceled')),
  is_test boolean not null default false,
  ordered_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (seller_id, temu_order_sn)
);
create index on orders (seller_id, status, ordered_at desc);

-- 발주 한 건 = 주문 항목 하나. order_id 가 유일해서 한 주문은 한 번만 발주된다.
create table purchase_orders (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers on delete cascade,
  supplier_id uuid not null references suppliers,
  order_id uuid not null unique references orders on delete cascade,
  cost_krw integer not null default 0,     -- 발주 시점 공급가 × 수량
  status text not null default 'sent'
    check (status in ('sent', 'shipped', 'pushed', 'push_failed', 'canceled')),
  carrier text,
  tracking_number text,
  push_error text,
  payout_id uuid,
  sent_at timestamptz not null default now(),
  shipped_at timestamptz,
  pushed_at timestamptz
);
create index on purchase_orders (seller_id, supplier_id, status);

create table payouts (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers on delete cascade,
  supplier_id uuid not null references suppliers,
  amount_krw integer not null,
  memo text not null default '',
  paid_at timestamptz not null default now()
);
alter table purchase_orders add foreign key (payout_id) references payouts;

do $$
declare t text;
begin
  foreach t in array array['orders', 'purchase_orders', 'payouts'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy seller_only on %I
      using (seller_id = current_setting('app.seller_id')::uuid)
      with check (seller_id = current_setting('app.seller_id')::uuid)$p$, t);
    execute format('grant select, insert, update, delete on %I to sellerpick_app', t);
  end loop;
end $$;
