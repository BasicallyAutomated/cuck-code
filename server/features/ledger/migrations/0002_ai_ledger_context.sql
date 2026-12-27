-- What a call was for (A2.35, § AI spend › New contexts): the agent context of an agent call (its project,
-- session, subagent, task, automation run or reviewer check). `context` holds the whole context; the three columns
-- beside it are what the roll-ups read (person → session → task/feature → project). Null on rows written before the
-- runtime existed and on calls that are not an agent's (plain chat). Additive: old rows are untouched.
-- Both dialects: one column per statement (SQLite adds one at a time); the table-level check that context and its
-- kind come together is Postgres's (SQLite cannot add a constraint to a table; the one writer sets both or neither).
alter table ai_ledger add column context jsonb;
alter table ai_ledger add column context_kind text check (
  context_kind in ('project', 'session', 'subagent', 'task', 'automationRun', 'reviewerCheck')
);
alter table ai_ledger add column session_id text;
alter table ai_ledger add column task_id text;
create index ai_ledger_session on ai_ledger (org_id, session_id, created_at desc) where session_id is not null;
create index ai_ledger_task on ai_ledger (org_id, task_id) where task_id is not null;
