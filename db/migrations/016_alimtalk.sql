-- 메일을 안 쓰는 공급처: 발주가 생기면 알림톡으로 전용 링크를 보내고, 송장이 늦으면 한 번 더 알린다.
alter table suppliers add column contact_phone text;
alter table suppliers add column notified_at timestamptz; -- 마지막으로 발주 알림톡을 보낸(보내 본) 때
alter table suppliers add column reminded_at timestamptz; -- 마지막으로 송장 재촉 알림톡을 보낸 때
