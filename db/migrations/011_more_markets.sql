-- 판매처 늘리기(토스쇼핑·G마켓·옥션·11번가·카카오톡 스토어·카페24·엑셀로 넣는 기타 판매처), 시간 맞춘 자동 발주.

alter table store_connections drop constraint store_connections_platform_check;
alter table store_connections add constraint store_connections_platform_check
  check (platform in ('temu', 'coupang', 'naver', 'toss', 'gmarket', 'auction', 'elevenst', 'kakao', 'cafe24'));
alter table orders drop constraint orders_platform_check;
alter table orders add constraint orders_platform_check
  check (platform in ('temu', 'coupang', 'naver', 'toss', 'gmarket', 'auction', 'elevenst', 'kakao', 'cafe24', 'file'));

-- 자동 발주 시각(한국 시각 'HH:MM', 3개까지). 비면 주문이 들어올 때마다 바로.
alter table automation_settings add column order_times text[] not null default '{}';
alter table automation_settings add column skip_holidays boolean not null default true;
-- 공급처만 따로 정한 시각(null 이면 전체 설정)과, 마지막으로 시간 맞춰 보낸 때.
alter table suppliers add column order_times text[];
alter table suppliers add column last_scheduled_at timestamptz;
