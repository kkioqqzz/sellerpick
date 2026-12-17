-- 엑셀 발주서: 공급처마다 자기 양식(칸 이름·순서)을 기억하고, 발주서로 이미 보낸 발주를 표시한다.
alter table suppliers add column sheet_columns jsonb;            -- [{ "h": "수취인명", "f": "name" }, ...] 없으면 기본 양식
alter table purchase_orders add column sheet_sent_at timestamptz; -- 발주서(엑셀·메일)로 공급처에 넘긴 때. 두 번 보내 중복 발송되는 걸 막는다.
