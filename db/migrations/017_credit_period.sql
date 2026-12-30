-- 요금제 크레딧을 달력 달이 아니라 결제한 날부터 한 달마다 준다(1개월만 결제하고 달이 바뀔 때 두 번 받지 않게).
alter table sellers add column credit_from timestamptz;
-- sellers 는 앱 권한 밖이라 내 요금제 기간만 읽는 창구를 둔다.
create function my_plan_period() returns table (credit_from timestamptz, plan_until timestamptz)
  language sql stable security definer set search_path = public
  as $$ select s.credit_from, s.plan_until from sellers s where s.id = current_setting('app.seller_id')::uuid $$;
