-- 마케터 링크 하나로 클릭 → 가입 → 사용 → 결제를 한 사람씩 잇는다.
-- token 은 우리가 만든 임의 값이고, 인정 기간(30일)이 지나면 정기 작업이 지운다.
alter table marketer_clicks add column token uuid unique default gen_random_uuid();
alter table marketer_clicks add column last_at timestamptz not null default now(); -- 마지막으로 누른 때(인정 기간의 시작)
update marketer_clicks set last_at = created_at;
alter table marketer_signups add column click_id bigint references marketer_clicks on delete set null;
create index on marketer_signups (click_id);
