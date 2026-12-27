-- A Claude Code session's Ultrareview (2026-11-28: a Claude Code session has; ../ultrareview.ts): `claude ultrareview` run in the project's folder as the session's Claude
-- account, a cloud review that takes minutes. One row per review, the latest the one the page shows; one runs at a time
-- per session (the server's own registry decides that; a row still `running` at start is one a restart cut off, and is
-- marked failed then).
--   `target`       null (the branch against its default branch), a PR number, or a base branch or commit
--   `state`        running → done (exit 0) or failed (did not launch, errored, timed out, stopped, or a restart)
--   `exit_code`    its exit code; null while running or when it was stopped
--   `error`        why it failed, said plainly
--   `stderr_tail`  the end of its stderr (progress and errors), scrubbed of secrets
--   `findings`     what it printed on stdout with `--json` (its bugs.json), scrubbed and capped; read defensively
-- Deleting the session deletes its reviews (and the server stops one still running).
create table code_ultrareviews (
  id uuid primary key,
  session_id uuid not null references agent_sessions (id) on delete cascade,
  target text check (target is null or length(target) between 1 and 200),
  state text not null check (state in ('running', 'done', 'failed')),
  started_at timestamptz not null,
  ended_at timestamptz,
  exit_code integer,
  error text check (error is null or length(error) <= 2000),
  stderr_tail text check (stderr_tail is null or length(stderr_tail) <= 4000),
  findings text check (findings is null or length(findings) <= 1000000)
);
create index code_ultrareviews_session on code_ultrareviews (session_id, started_at);
