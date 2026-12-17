-- 판매처 여러 개: 테무 + 쿠팡 + 네이버 스마트스토어. 모두 공식 판매자 API.

alter table store_connections drop constraint store_connections_platform_check;
alter table store_connections add constraint store_connections_platform_check check (platform in ('temu', 'coupang', 'naver'));
-- 쿠팡(vendorId·accessKey·secretKey)·네이버(clientId·clientSecret) 인증 정보 JSON 을 앱 키로 암호화해서.
alter table store_connections add column creds_enc text;

-- 주문이 어느 판매처 것인지. 주문번호 열(temu_*)은 이름만 테무이고 모든 판매처 번호를 담는다.
alter table orders add column platform text not null default 'temu' check (platform in ('temu', 'coupang', 'naver'));
alter table orders add column market_ref jsonb not null default '{}'; -- 송장 등록 때 쓰는 판매처 쪽 번호들
alter table orders add column ship_by timestamptz;                    -- 판매처가 알려 준 발송 기한(없으면 발송 소요일로 계산)
alter table orders drop constraint orders_seller_id_temu_order_sn_key;
alter table orders add constraint orders_seller_platform_sn_key unique (seller_id, platform, temu_order_sn);

-- 쿠팡·네이버 상품번호 → 셀러픽 상품. 주문 화면에서 한 번 이어 주면 다음 주문부터 자동으로 공급사가 붙는다.
create table product_links (
  seller_id uuid not null references sellers on delete cascade,
  platform text not null,
  market_goods_id text not null,
  product_id uuid not null references products on delete cascade,
  primary key (seller_id, platform, market_goods_id)
);
alter table product_links enable row level security;
create policy seller_only on product_links
  using (seller_id = current_setting('app.seller_id')::uuid)
  with check (seller_id = current_setting('app.seller_id')::uuid);
grant select, insert, update, delete on product_links to sellerpick_app;
