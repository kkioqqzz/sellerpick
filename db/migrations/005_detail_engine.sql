-- 상세페이지 엔진 v2: 셀러가 적는 한 줄(누구에게 팔지, 선택)과 말로 고친 횟수.
alter table products
  add column pitch text not null default '',
  add column revisions int not null default 0;
