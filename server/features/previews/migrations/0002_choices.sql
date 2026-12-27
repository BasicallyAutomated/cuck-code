-- Choices (ledger A2c.6): a session proposes N options, the person picks one, and the pick goes back to that session.
-- Server-wide rows read and written only by the previews module, after its own access decision (as 0001).
create table preview_choices (
  id text primary key,
  project_id text not null,
  -- The session that asked, and the person it belongs to (only that person can pick).
  session_id text not null,
  asked_by text not null,
  question text not null check (char_length(question) between 1 and 1000),
  -- JSON array of { id, title, description, pageId }.
  options_json text not null,
  status text not null default 'open' check (status in ('open', 'picked')),
  picked_option text,
  picked_by text,
  picked_at timestamp with time zone,
  created_at timestamp with time zone not null default current_timestamp
);

create index preview_choices_project on preview_choices (project_id);
