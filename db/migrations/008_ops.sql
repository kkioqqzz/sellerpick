-- 운영: 요금제 기간, 비밀번호 재설정, 고객 정보 보관 기간, 탈퇴.

-- 유료 요금제가 끝나는 때. null 이면 끝나지 않음(무료이거나 운영자가 기간 없이 준 것).
alter table sellers add column plan_until timestamptz;

-- 비밀번호 재설정 링크. 토큰은 해시만 저장, 1시간짜리, 셀러당 하나.
create table password_resets (
  token_hash text primary key,
  seller_id uuid not null unique references sellers on delete cascade,
  expires_at timestamptz not null
);

-- 보관 기간이 지나 받는 분 정보를 지운 주문 표시.
alter table orders add column recipient_purged_at timestamptz;

-- 탈퇴한 이메일(해시). 다시 가입해도 가입 축하 크레딧을 또 주지 않으려고.
create table deleted_accounts (
  email_hash text primary key,
  deleted_at timestamptz not null default now()
);
