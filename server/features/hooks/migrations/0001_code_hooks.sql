-- Hooks (A5.2, Claude Code parity; DESIGN § Legacy project import: "hooks are listed for review, never switched on
-- by themselves, because a hook runs code"): a code project's commands, run in the PROJECT'S SANDBOX (never on the
-- server) at PreToolUse, PostToolUse, Stop, SessionStart and UserPromptSubmit.
--
-- The review rule lives in the table itself: a hook is `enabled` only with a review of its CURRENT command
-- (`reviewed_command_sha256` equal to the command's hash, a reviewer and a time). An imported hook arrives with no
-- review, so no write, through the API or not, can turn it on until a person reviews it; changing the command
-- clears the review unless the same write records a new one. Row-level security keeps a project's hooks and runs to
-- whoever can see the project; the service narrows writes to whoever manages it.

create table code_hooks (
  id uuid primary key default (gen_random_uuid()),
  project_id uuid not null references code_projects (id) on delete cascade,
  event text not null check (event in ('PreToolUse', 'PostToolUse', 'Stop', 'SessionStart', 'UserPromptSubmit')),
  matcher text check (matcher is null or length(matcher) between 1 and 200),
  command text not null check (length(command) between 1 and 4000),
  command_sha256 text not null check (length(command_sha256) = 64),
  timeout_ms integer not null check (timeout_ms between 100 and 600000),
  required boolean not null default false,
  enabled boolean not null default false,
  source text not null default 'manual' check (source in ('manual', 'import')),
  imported_from text,
  reviewed_by uuid references users (id) on delete set null,
  reviewed_at timestamptz,
  reviewed_command_sha256 text,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  check (not enabled or (reviewed_at is not null and reviewed_command_sha256 = command_sha256)),
  check ((reviewed_at is null) = (reviewed_command_sha256 is null))
);
create index code_hooks_project_event on code_hooks (project_id, event) where enabled;

create table code_hook_runs (
  id uuid primary key default (gen_random_uuid()),
  project_id uuid not null references code_projects (id) on delete cascade,
  hook_id uuid references code_hooks (id) on delete set null,
  session_id text not null,
  event text not null,
  decision text not null check (decision in ('continue', 'allow', 'deny', 'ask', 'block')),
  reason text,
  outcome text not null check (outcome in ('ran', 'timeout', 'crashed')),
  detail text,
  duration_ms integer not null check (duration_ms >= 0),
  ran_at timestamptz not null
);
create index code_hook_runs_project_at on code_hook_runs (project_id, ran_at desc);
