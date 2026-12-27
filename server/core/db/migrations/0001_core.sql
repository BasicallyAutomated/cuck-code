-- The core: the job queue, idempotency keys and rate-limit counters (defaults as `(expression)`, `now()` and
-- `gen_random_uuid()` registered on the SQLite connection by core/db/sqlite.ts).

-- The job queue (core/jobs/queue.ts): claimed with one `update … returning` (one writer).
create table jobs (
  id uuid primary key default (gen_random_uuid()),
  type text not null,
  payload jsonb not null default '{}',
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed')),
  run_at timestamptz not null default (now()),
  attempts integer not null default 0,
  max_attempts integer not null default 5 check (max_attempts > 0),
  dedupe_key text,
  trace_parent text,
  locked_at timestamptz,
  locked_by text,
  last_error text,
  created_at timestamptz not null default (now()),
  finished_at timestamptz
);
create index jobs_ready on jobs (run_at, id) where status = 'pending';
create index jobs_running on jobs (locked_at) where status = 'running';
create unique index jobs_dedupe on jobs (type, dedupe_key) where dedupe_key is not null and status in ('pending', 'running');
-- A signed-in request may enqueue (in its own transaction: the job exists only if the request commits).

-- Idempotency-Key replay (core/http/idempotency.ts). System scope only.
create table idempotency_keys (
  scope text not null,
  key text not null,
  request_hash text not null,
  status_code integer,
  response_body text,
  response_type text,
  created_at timestamptz not null default (now()),
  primary key (scope, key)
);
create index idempotency_keys_created on idempotency_keys (created_at);

-- Fixed-window rate-limit counters (core/http/rate-limit.ts). Keys are hashed: no raw IP or email is stored.
create table rate_limit_counters (
  bucket text not null,
  key_hash text not null,
  window_start timestamptz not null,
  count integer not null,
  primary key (bucket, key_hash, window_start)
);
create index rate_limit_counters_window on rate_limit_counters (window_start);
