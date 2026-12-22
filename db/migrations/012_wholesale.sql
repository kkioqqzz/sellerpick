-- 도매몰 공식 API 연결(도매꾹·도매매, 오너클랜). mall_session_enc 는 암호화한 연결 값.
alter table suppliers add column mall text check (mall in ('domeggook', 'ownerclan'));
alter table suppliers add column mall_session_enc text;
alter table suppliers add column mall_error text;
-- 판매처 옵션 글자 → 도매몰 옵션. 한 번 고르면 다음 주문부터 그대로 쓴다.
alter table products add column mall_options jsonb not null default '{}';
-- 도매몰 쪽 주문번호. sending 은 주문을 보냈는데 들어갔는지 아직 모르는 상태라 자동으로 다시 보내지 않는다.
alter table purchase_orders add column mall_order_no text;
alter table purchase_orders add column mall_sending_at timestamptz;
alter table purchase_orders add column mall_note text;
alter table purchase_orders add column mall_checked_at timestamptz; -- 마지막으로 송장을 물어본 때
create unique index on purchase_orders (supplier_id, mall_order_no) where mall_order_no is not null;
alter table payouts drop constraint payouts_method_check;
alter table payouts add constraint payouts_method_check check (method in ('transfer', 'deposit', 'mall'));
