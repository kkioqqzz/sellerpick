-- 도매꾹·도매매 공식 API 연결. 비밀번호는 저장하지 않고 로그인으로 받은 세션만 암호화해 둔다.
alter table suppliers add column mall_session_enc text;
alter table suppliers add column mall_error text;
-- 도매몰 쪽 주문번호와, 마지막으로 송장을 물어본 때.
alter table purchase_orders add column mall_order_no text;
alter table purchase_orders add column mall_checked_at timestamptz;
create unique index on purchase_orders (supplier_id, mall_order_no) where mall_order_no is not null;
