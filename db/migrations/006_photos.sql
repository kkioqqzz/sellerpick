-- 셀러가 폰으로 올린 사진과 학스필드 연출 컷. 테무·학스필드가 주소로 가져가야 해서
-- /api/photo/<id> 는 로그인 없이 열린다(id는 추측할 수 없는 uuid). 저장 전에 위치 정보(EXIF)는 지운다.
create table photos (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers on delete cascade,
  data bytea not null,
  created_at timestamptz not null default now()
);
alter table photos enable row level security;
create policy seller_only on photos
  using (seller_id = current_setting('app.seller_id')::uuid)
  with check (seller_id = current_setting('app.seller_id')::uuid);
grant select, insert, delete on photos to sellerpick_app;
