-- 출시 준비: 입금 신청, 약관 동의·이메일 확인, 발송지연, 반품·교환, 매입 배송비, 도매몰 값·품절 확인, 판매 금액과 수수료.

-- 셀러가 앱에서 넣는 요금제·크레딧 신청. 운영자가 입금을 확인하면 켜진다. 기다리는 신청은 셀러마다 하나.
create table billing_requests (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers on delete cascade,
  kind text not null check (kind in ('plan', 'credit')),
  plan text check (plan in ('standard', 'pro')),
  months integer check (months between 1 and 12),
  credits integer check (credits > 0),
  amount_krw integer not null check (amount_krw > 0),
  depositor text not null,
  status text not null default 'open' check (status in ('open', 'done', 'canceled')),
  created_at timestamptz not null default now(),
  done_at timestamptz,
  check ((kind = 'plan') = (plan is not null and months is not null) and (kind = 'credit') = (credits is not null))
);
create unique index on billing_requests (seller_id) where status = 'open';

-- 가입할 때 약관·개인정보 동의한 시각, 이메일을 확인한 시각(지금까지 가입한 사람은 확인한 것으로 본다), 하루 한 번 알림 메일을 보낸 날.
alter table sellers add column terms_agreed_at timestamptz;
alter table sellers add column email_verified_at timestamptz;
alter table sellers add column last_digest_on date;
update sellers set email_verified_at = created_at;

-- 반품·교환·취소 요청(환불은 셀러가 판매처에서 직접 한다)과 발송지연.
alter table orders add column claim_kind text check (claim_kind in ('cancel', 'return', 'exchange'));
alter table orders add column claim_note text not null default '';
alter table orders add column claim_at timestamptz;
alter table orders add column claim_done_at timestamptz;
alter table orders add column delay_reason text;

-- 고객이 낸 금액과 판매처 수수료. 판매처가 안 알려 주면 비워 두고 판매가와 수수료율로 어림한다.
alter table orders add column sale_krw integer;
alter table orders add column fee_krw integer;
create table market_fees (
  seller_id uuid not null references sellers on delete cascade,
  market text not null,
  pct numeric(4, 1) not null check (pct between 0 and 50),
  primary key (seller_id, market)
);

-- 공급처가 받는 배송비(한 고객 주문에 한 번). purchase_orders.cost_krw 는 이 배송비를 더한 금액이다.
alter table suppliers add column ship_fee_krw integer not null default 0 check (ship_fee_krw >= 0);
alter table purchase_orders add column ship_krw integer not null default 0;

-- 도매몰에서 확인한 품절·값 오름.
alter table products add column mall_alert text;
alter table products add column mall_alert_at timestamptz;
alter table products add column mall_checked_at timestamptz;

do $$
declare t text;
begin
  foreach t in array array['billing_requests', 'market_fees'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy seller_only on %I
      using (seller_id = current_setting('app.seller_id')::uuid)
      with check (seller_id = current_setting('app.seller_id')::uuid)$p$, t);
    execute format('grant select, insert, update, delete on %I to sellerpick_app', t);
  end loop;
end $$;
