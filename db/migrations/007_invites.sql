-- 초대 코드. 코드는 처음 '친구 초대' 화면을 열 때 만든다(기존 셀러도 그때 생김).
alter table sellers add column invite_code text unique;
alter table sellers add column invited_by uuid references sellers on delete set null;

-- 초대 보상 기록. 같은 친구·같은 보상은 한 번만(기본 키로 막음).
create table invite_rewards (
  invitee_id uuid not null references sellers on delete cascade,
  inviter_id uuid not null references sellers on delete cascade,
  kind text not null check (kind in ('activated', 'paid')),
  credits integer not null,
  created_at timestamptz not null default now(),
  primary key (invitee_id, kind)
);
create index on invite_rewards (inviter_id, created_at);
