-- 자동화가 스스로 이어 가게 하는 값들.
-- push_tries: 판매처 송장 등록을 자동으로 다시 해 본 횟수(점점 늦춰 다섯 번까지).
-- alert: 공급처에 셀러가 직접 알려야 하는 일(이미 넘긴 발주의 취소·수량 변경). 메일로 알렸으면 비어 있다.
alter table purchase_orders add column push_tries integer not null default 0;
alter table purchase_orders add column alert text;
