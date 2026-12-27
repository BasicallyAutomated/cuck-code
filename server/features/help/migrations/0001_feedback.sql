-- Feedback (src/api/contract/help.ts › sendFeedback): what a person sends from "Send feedback", with the diagnostics they
-- chose to include. The inbox is this table: whoever runs the product reads it (SQL, a BI tool, a job that forwards
-- new rows to a ticket system); the contract has no endpoint to list it.
--
-- A person's feedback is theirs: it goes with their account (cascade), and its policy matches the author only. It is
-- not tied to an organisation, since "Send feedback" works wherever the person is.
--
-- Both dialects (L.7): SQLite takes the `uuid[]` column as a declared type and stores the list as JSON text (its driver
-- binds an array that way; ../repo.ts › attachmentIdsOf reads either). Row-level security is Postgres's.

create table feedback (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  -- The organisation the person was working in, when they were in one (context for whoever reads it).
  org_id uuid references orgs (id) on delete set null,
  category text not null check (category in ('bug', 'idea', 'praise', 'other')),
  message text not null check (length(message) between 1 and 5000),
  -- Screenshots uploaded first (attachments the person could see).
  attachment_ids uuid[] not null default '{}',
  -- Exactly what "Include diagnostics" showed; null unless they chose to send it.
  diagnostics jsonb,
  created_at timestamptz not null
);
create index feedback_inbox on feedback (created_at desc, id);
