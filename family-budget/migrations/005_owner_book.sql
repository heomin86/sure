-- The book is provisioned with the app. A visitor cannot create one.
alter table share_links add column if not exists token_hash text;
alter table share_links drop column if exists token;
delete from share_links where token_hash is null;

insert into households (id, stage, created_at)
select 'h_family_book', 'production', '2026-12-01T00:00:00.000Z'
where not exists (select 1 from households where stage = 'production');

insert into share_links (stage, household_id, token_hash, created_at)
select 'production', picked.id, 'd5ab72e727c3b1043ec6602ad62dfe3d0d4a83c97d14293245430e4549f65729', '2026-12-01T00:00:00.000Z'
from (
  select id from households where stage = 'production' order by created_at asc limit 1
) as picked
where not exists (select 1 from share_links where stage = 'production');

update entries as entry
set household_id = link.household_id
from share_links as link
where link.stage = 'production'
  and entry.stage = 'production'
  and entry.household_id is null
  and not exists (
    select 1 from entries as other
    where other.household_id = link.household_id and other.id = entry.id
  );

alter table share_links alter column token_hash set not null;
