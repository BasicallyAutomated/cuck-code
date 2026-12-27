-- Hand-backs (A2.42; server/features/approvals/hand-backs.ts): a command the agent was refused, or asks a person to
-- run, handed back as a card with Run and Copy. Run is a one-time approval of EXACTLY this command: `args_hash` is
-- what it is bound to, and `ran_at` is set once (the guarded update is the claim), so a second Run, or a Run of a
-- changed command, is refused and needs a fresh hand-back.
--
-- Every row is its person's, in one organisation (row-level security, like the approvals they stand for).
create table hand_backs (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  session_id text not null,
  project_id text not null,
  kind text not null check (kind in ('run', 'approve')),
  command text not null check (length(command) between 1 and 8000),
  cwd text,
  args_hash text not null
    ,
  rule_id text,
  rule_text text,
  status text not null default 'offered' check (status in ('offered', 'running', 'succeeded', 'failed', 'expired')),
  result jsonb,
  created_at timestamptz not null,
  ran_at timestamptz,
  ran_by uuid references users (id) on delete set null
);
create index hand_backs_session on hand_backs (user_id, session_id, created_at desc);
