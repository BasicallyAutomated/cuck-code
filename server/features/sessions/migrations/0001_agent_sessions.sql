-- Agent sessions (A2.3; server/features/sessions): a person's coding-agent sessions on a project, their turns (each
-- saved whole as it changes: the runtime's Turn), the live events of every turn with their offsets (what a refreshed
-- page re-attaches to: `after` an offset it already has), and the cards waiting on the person (a permission
-- request, an edit to review hunk by hunk). A session is its person's: nobody else reads it, and its ledger context
-- (session, subagent or task) is fixed when it starts.

create table agent_sessions (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  org_id uuid references orgs (id) on delete cascade,
  project_id uuid not null references code_projects (id) on delete cascade,
  profile text not null check (profile in ('code', 'chat')),
  mode text not null check (mode in ('plan', 'ask', 'acceptEdits', 'auto', 'bypass')),
  title text not null default '',
  parent_id uuid references agent_sessions (id) on delete cascade,
  subagent jsonb,
  status text not null default 'idle' check (status in ('idle', 'running', 'waiting', 'parked', 'closed')),
  -- The ledger context its calls bill under (A2.35).
  ledger jsonb not null,
  task_id text,
  created_at timestamptz not null,
  updated_at timestamptz not null
);
create index agent_sessions_project on agent_sessions (user_id, project_id, created_at desc, id);
create index agent_sessions_parent on agent_sessions (parent_id) where parent_id is not null;

create table agent_turns (
  id uuid primary key,
  session_id uuid not null references agent_sessions (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  status text not null check (status in ('running', 'done', 'stopped', 'failed', 'interrupted')),
  turn jsonb not null,
  started_at timestamptz not null,
  updated_at timestamptz not null
);
create index agent_turns_session on agent_turns (session_id, started_at, id);

-- Every event a turn streamed, in order: `seq` is the offset a client re-attaches after. `run_key` is the reply's
-- client id (what the page that started it, or that page refreshed, asks for), known before the turn has an id.
create table agent_turn_events (
  run_key text not null,
  session_id uuid not null references agent_sessions (id) on delete cascade,
  seq integer not null check (seq >= 1),
  user_id uuid not null references users (id) on delete cascade,
  -- The event as it was sent, byte for byte (text, not jsonb: a replay must equal the live stream exactly).
  event text not null,
  created_at timestamptz not null,
  primary key (run_key, seq)
);
create index agent_turn_events_session on agent_turn_events (session_id, run_key);

-- A card waiting on the person: a permission request, or an edit to review (its hunks decided one by one).
create table agent_pending (
  id uuid primary key,
  session_id uuid not null references agent_sessions (id) on delete cascade,
  turn_id uuid,
  user_id uuid not null references users (id) on delete cascade,
  kind text not null check (kind in ('permission', 'edit')),
  part jsonb not null,
  status text not null check (status in ('pending', 'decided')),
  created_at timestamptz not null,
  decided_at timestamptz
);
create index agent_pending_session on agent_pending (session_id, status);
