-- AI 상담봇: 셀러가 먼저 넣어 둔 필수 정보로 고객 질문에 답하고, 못 하면 셀러에게 넘긴다.
create table cs_settings (
  seller_id uuid primary key references sellers on delete cascade,
  enabled boolean not null default false,
  public_slug text not null unique default encode(gen_random_bytes(9), 'hex'),
  store_name text not null default '',
  shipping_info text not null default '',
  return_policy text not null default '',
  hours text not null default '',
  extra_faq text not null default '',
  updated_at timestamptz not null default now()
);

create table cs_conversations (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references sellers on delete cascade,
  visitor_token_hash text not null unique,
  status text not null default 'bot' check (status in ('bot', 'handoff', 'closed')),
  handoff_reason text,
  seller_unread boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on cs_conversations (seller_id, status, updated_at desc);

create table cs_messages (
  id bigserial primary key,
  seller_id uuid not null references sellers on delete cascade,
  conversation_id uuid not null references cs_conversations on delete cascade,
  role text not null check (role in ('customer', 'bot', 'seller')),
  body text not null,
  created_at timestamptz not null default now()
);
create index on cs_messages (conversation_id, id);

do $$
declare t text;
begin
  foreach t in array array['cs_settings', 'cs_conversations', 'cs_messages'] loop
    execute format('alter table %I enable row level security', t);
    execute format($p$create policy seller_only on %I
      using (seller_id = current_setting('app.seller_id')::uuid)
      with check (seller_id = current_setting('app.seller_id')::uuid)$p$, t);
    execute format('grant select, insert, update, delete on %I to sellerpick_app', t);
  end loop;
end $$;
grant usage on sequence cs_messages_id_seq to sellerpick_app;
