create table if not exists users (
  id text primary key,
  email text not null unique,
  password_hash text not null,
  created_at timestamptz not null
);

create table if not exists sessions (
  token_hash text primary key,
  user_id text not null references users (id),
  expires_at timestamptz not null
);

create table if not exists households (
  id text primary key,
  stage text not null,
  created_at timestamptz not null,
  constraint households_stage_check check (stage in ('production', 'preview'))
);

create table if not exists members (
  household_id text not null references households (id),
  user_id text not null references users (id),
  stage text not null,
  role text not null,
  primary key (household_id, user_id),
  constraint members_stage_check check (stage in ('production', 'preview')),
  constraint members_role_check check (role in ('owner', 'member'))
);

create unique index if not exists members_one_owner on members (household_id) where role = 'owner';
create unique index if not exists members_one_book on members (user_id, stage);

create table if not exists invites (
  token_hash text primary key,
  household_id text not null references households (id),
  stage text not null,
  expires_at timestamptz not null,
  used_by text
);

alter table entries add column if not exists household_id text references households (id);
alter table entries drop constraint if exists entries_pkey;

create unique index if not exists entries_household_entry on entries (household_id, id);
create index if not exists entries_household_idx on entries (household_id, entry_date);
