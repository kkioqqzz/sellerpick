-- 크레딧을 먼저 받고 오래 걸리는 일을 하다 서버가 꺼지면 돌려줄 수 있게 '안 끝남'을 남긴다.
alter table credit_ledger add column unfinished boolean not null default false;
create index on credit_ledger (created_at) where unfinished;
