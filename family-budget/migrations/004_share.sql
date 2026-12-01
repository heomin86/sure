create table if not exists share_links (
  stage text primary key,
  household_id text not null references households (id),
  token text not null,
  created_at timestamptz not null,
  constraint share_links_stage_check check (stage in ('production', 'preview'))
);

create table if not exists share_sessions (
  token_hash text primary key,
  stage text not null,
  expires_at timestamptz not null,
  constraint share_sessions_stage_check check (stage in ('production', 'preview'))
);
