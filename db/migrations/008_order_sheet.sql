-- 엑셀 발주서: 공급처마다 자기 양식(칸 이름·순서·형식)을 기억하고, 발주서로 이미 보낸 발주를 표시한다.
alter table suppliers add column sheet_template jsonb;           -- { columns: [{h, f}], pre, format, sheet, sender, senderPhone }. 없으면 기본 양식
alter table purchase_orders add column sheet_sent_at timestamptz; -- 발주서(엑셀·메일·복사)로 공급처에 넘긴 때. 두 번 보내 중복 발송되는 걸 막는다.
alter table products add column supplier_code text not null default ''; -- 공급처(도매몰) 상품코드. 대량 주문 양식에 들어간다.
