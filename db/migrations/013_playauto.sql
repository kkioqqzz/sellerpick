-- 플레이오토로 가져온 주문. 판매처 이름은 orders.market_ref.mall 에 남긴다.
alter table store_connections drop constraint store_connections_platform_check;
alter table store_connections add constraint store_connections_platform_check
  check (platform in ('temu', 'coupang', 'naver', 'toss', 'gmarket', 'auction', 'elevenst', 'kakao', 'cafe24', 'playauto'));
alter table orders drop constraint orders_platform_check;
alter table orders add constraint orders_platform_check
  check (platform in ('temu', 'coupang', 'naver', 'toss', 'gmarket', 'auction', 'elevenst', 'kakao', 'cafe24', 'playauto', 'file'));
