create table if not exists auth_attempts (
  bucket text primary key,
  failures integer not null,
  window_start timestamptz not null
);
