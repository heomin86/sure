create table if not exists entries (
  stage text not null,
  id text not null,
  type text not null,
  entry_date text not null,
  amount bigint not null,
  category text not null,
  memo text not null default '',
  cycle text not null default 'none',
  currency text not null default 'KRW',
  created_at timestamptz not null,
  primary key (stage, id),
  constraint entries_stage_check check (stage in ('production', 'preview')),
  constraint entries_type_check check (type in ('income', 'expense')),
  constraint entries_cycle_check check (cycle in ('none', 'daily', 'weekly', 'biweekly', 'monthly', 'yearly')),
  constraint entries_currency_check check (currency in ('KRW', 'AUD')),
  constraint entries_amount_check check (amount >= 1 and amount <= 999999999999),
  constraint entries_category_check check (char_length(category) between 1 and 20),
  constraint entries_memo_check check (char_length(memo) <= 80),
  constraint entries_date_check check (entry_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
);

insert into entries (stage, id, type, entry_date, amount, category, memo, cycle, currency, created_at)
values
  ('production', 'seed-aud-grocery-weekly-20261128', 'expense', '2026-11-28', 200, '식비', '장보기', 'weekly', 'AUD', '2026-11-28T00:00:00.000Z'),
  ('production', 'seed-aud-dining-biweekly-20261128', 'expense', '2026-11-28', 100, '식비', '외식', 'biweekly', 'AUD', '2026-11-28T00:00:01.000Z'),
  ('preview', 'seed-aud-grocery-weekly-20261128', 'expense', '2026-11-28', 200, '식비', '장보기', 'weekly', 'AUD', '2026-11-28T00:00:00.000Z'),
  ('preview', 'seed-aud-dining-biweekly-20261128', 'expense', '2026-11-28', 100, '식비', '외식', 'biweekly', 'AUD', '2026-11-28T00:00:01.000Z')
on conflict (stage, id) do nothing;
