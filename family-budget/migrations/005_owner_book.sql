-- Schema only. The share address is created per deployment, not stored in this file.
alter table share_links add column if not exists token_hash text;
alter table share_links drop column if exists token;
delete from share_links where token_hash is null;

insert into households (id, stage, created_at)
select 'h_family_book', 'production', '2026-12-01T00:00:00.000Z'
where not exists (select 1 from households where stage = 'production');

alter table share_links alter column token_hash set not null;
