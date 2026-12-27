-- The attention inbox (A2b.7) and batched questions (A2b.12; server/features/attention): one list of what waits on a
-- person across approvals, sessions, runs and questions, the batches of questions an agent asked without stopping,
-- and the follow-up tasks an overturning answer made.
--
-- Every row is its person's, in one organisation: a person reads and changes their own rows in the organisation they
-- are working in, and nobody else's (row-level security, the same shape as notifications). An item names its
-- source by a dedupe key (`approval:<id>`, `session:<id>:turn:<id>`, `batch:<id>`), so filing the same thing twice is
-- one row and a second sweep never makes a second badge.

create table attention_items (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  org_id uuid references orgs (id) on delete cascade,
  kind text not null check (kind in ('permission', 'question_batch', 'review', 'parked', 'supervisor', 'spend_tripwire')),
  dedupe_key text not null,
  project_id text not null,
  -- The contract's AttentionSource: { kind: 'session', sessionId } | { kind: 'run', runId } | { kind: 'automation', automationRunId }.
  source jsonb not null,
  title text not null check (char_length(title) between 1 and 300),
  part_id text,
  urgency text not null default 'normal' check (urgency in ('normal', 'high')),
  status text not null default 'open' check (status in ('open', 'done', 'dismissed')),
  -- Null while unread; a read item stays open until it is resolved or dismissed.
  read_at timestamptz,
  created_at timestamptz not null,
  resolved_at timestamptz
);
create unique index attention_items_dedupe on attention_items (user_id, dedupe_key);
create index attention_items_person on attention_items (user_id, status, created_at desc, id);

-- A batch of questions as one part, kept whole (the contract's QuestionBatchPart), one open batch per session.
create table attention_batches (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  org_id uuid references orgs (id) on delete cascade,
  project_id text not null,
  session_id text not null,
  part jsonb not null,
  attention_id uuid references attention_items (id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null
);
create index attention_batches_session on attention_batches (user_id, session_id, updated_at desc);

-- The task an answer that overturned an assumption made: ONE per question, whatever happens to the answer after.
create table question_follow_ups (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  org_id uuid references orgs (id) on delete cascade,
  project_id text not null,
  session_id text not null,
  batch_id uuid not null references attention_batches (id) on delete cascade,
  question_id text not null,
  title text not null check (char_length(title) between 1 and 300),
  status text not null default 'open' check (status in ('open', 'done')),
  created_at timestamptz not null,
  unique (batch_id, question_id)
);
