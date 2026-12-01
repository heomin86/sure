-- Holds the address created for this deployment. The value is written at boot, not in source.
create table if not exists share_delivery (
  stage text primary key,
  token text not null,
  created_at timestamptz not null,
  constraint share_delivery_stage_check check (stage in ('production', 'preview'))
);
