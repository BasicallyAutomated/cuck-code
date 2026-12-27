-- Approvals (src/api/contract/approvals.ts, approval-requests.ts): requests an agent, model, automation or plugin
-- files before it acts, the "always" grants a decision leaves behind, the trust policies that decide what is asked,
-- and each user's routing (escalation, delegation, default expiry). Everything belongs to one organisation.
-- Row-level security, the grants and the hash's regex check are Postgres-only; local mode (SQLite) has one person
-- and the local guard stands where they stand.

create table approval_requests (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  -- Who filed it, and from which session: that session can never decide it (no self-approval).
  created_by uuid not null references users (id) on delete cascade,
  created_session uuid,
  v integer not null,
  tool text not null,
  title text not null,
  reason text,
  args jsonb not null,
  -- sha256 hex of the canonical arguments (canonicalArgs): a decision names the hash it saw.
  args_hash text not null
    ,
  preview jsonb not null,
  risk text not null,
  source text not null,
  requester jsonb not null,
  requester_id text not null,
  -- The requester's owner (ApprovalRequester.ownerId), a user who may always see and decide it.
  owner_id text,
  run jsonb,
  run_id text,
  conversation_id text,
  message_id text,
  actions jsonb not null,
  fields jsonb,
  meta jsonb not null,
  mode text not null check (mode in ('live', 'dry_run')),
  status text not null check (
    status in ('pending', 'approved', 'rejected', 'expired', 'cancelled', 'running', 'done', 'failed')),
  assignee jsonb,
  assignee_kind text check (assignee_kind in ('user', 'role')),
  assignee_id text,
  -- Written from the server's clock (millisecond keys for cursor pages, server/core/db/paging.ts).
  created_at timestamptz not null,
  expires_at timestamptz,
  expiry_action text not null check (expiry_action in ('approve', 'reject')),
  -- When the `approvals.escalate` job hands it on, and to whom (from the assignee's routing at filing time).
  escalate_at timestamptz,
  escalate_to jsonb,
  escalated_at timestamptz,
  decision jsonb,
  execution jsonb,
  policy jsonb,
  -- sha256 hex of the execute-once token (the token itself is answered once, by createApproval, and never stored).
  token_hash text not null,
  claimed_at timestamptz
);
create index approval_requests_org_created on approval_requests (org_id, created_at, id);
create index approval_requests_pending_expiry on approval_requests (expires_at) where status = 'pending';
create index approval_requests_pending_escalation on approval_requests (escalate_at)
  where status = 'pending' and escalated_at is null;
create index approval_requests_requester on approval_requests (org_id, requester_id, created_at);

-- "Always" approvals: a tool for one requester, everywhere (`tool`), in one run (`session`) or one conversation.
create table approval_grants (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  granted_by uuid not null references users (id) on delete cascade,
  requester_id text not null,
  tool text not null,
  scope text not null check (scope in ('tool', 'session', 'conversation')),
  -- The run or conversation id; null for `tool`.
  within text,
  created_at timestamptz not null
);
create index approval_grants_lookup on approval_grants (org_id, requester_id, tool);

-- Trust policies: the organisation's defaults (`org`, changed with `org.manage`) and each user's own overrides.
create table trust_policies (
  id uuid primary key,
  org_id uuid not null references orgs (id) on delete cascade,
  scope text not null check (scope in ('org', 'user')),
  -- The user a `user` policy belongs to; null for `org`.
  user_id uuid references users (id) on delete cascade,
  subject jsonb not null,
  level text not null check (level in ('autonomous', 'ask_risky', 'ask_all', 'dry_run')),
  tool_overrides jsonb not null,
  spend_cap jsonb,
  rate_cap jsonb,
  quiet_hours jsonb,
  updated_at timestamptz not null,
  check ((scope = 'user') = (user_id is not null))
);
create index trust_policies_org on trust_policies (org_id, scope, user_id);

-- A member sees the organisation's policies and their own; never another member's.

-- Routing, per user and organisation. Every member may read it (filing a request reads its assignee's delegation
-- and expiry); only its user changes it.
create table approval_routing (
  org_id uuid not null references orgs (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  escalate_after_minutes integer,
  escalate_to jsonb,
  delegate jsonb,
  default_expiry_minutes integer not null,
  low_risk_one_tap boolean not null,
  updated_at timestamptz not null,
  primary key (org_id, user_id)
);
