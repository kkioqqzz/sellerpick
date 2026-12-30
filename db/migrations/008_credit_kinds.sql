-- 크레딧 줄마다 종류를 붙인다. 요금제 크레딧(plan)은 그달에만 쓰고, 남은 건 다음 달 첫 접속 때 expire 줄로 없앤다.
-- buy: 충전, bonus: 가입·초대 선물, use: 사용, refund: 실패 환불.
alter table credit_ledger add column kind text not null default 'bonus'
  check (kind in ('plan', 'buy', 'bonus', 'use', 'refund', 'expire'));
update credit_ledger set kind = case
  when delta < 0 then 'use'
  when reason like '%환불%' then 'refund'
  when reason like '%가입%' or reason like '%초대%' then 'bonus'
  else 'buy' end;
create index on credit_ledger (seller_id, kind, id);
create index on cs_messages (seller_id, created_at);
