-- Machine notes, declared features and slot holds (ledger A3.25, A3.26, A3.28). Server-wide like fleet_machines:
-- only the fleet module reads them, in the system scope. Plain SQL in the subset both dialects share (A1.2).

-- A3.26: what a machine has that a job may need and no report can show (docker, git-history, firefox), declared by a
-- person: a JSON array of words, read back through the tag rules.
alter table fleet_machine_policy add column features text not null default '[]';

-- A3.28: the slots a machine holds back. kept: only unblocking work may use them; interactive: unattended and
-- background work may not. No row: the defaults (one kept slot from 3 jobs, an interactive one from 4).
create table fleet_machine_slots (
  machine_id text primary key references fleet_machines (id) on delete cascade,
  kept_slots integer not null check (kept_slots between 0 and 64),
  interactive_slots integer not null check (interactive_slots between 0 and 64),
  updated_at timestamptz not null default (now()),
  updated_by text
);

-- A3.25: notes on a machine (quirks, rules, what it can and cannot run, how to reach it). The row holds the current
-- text; every earlier text is a revision, so an edit never loses what was there.
create table fleet_machine_notes (
  id text primary key,
  machine_id text not null references fleet_machines (id) on delete cascade,
  body text not null check (length(body) between 1 and 2000),
  -- Who first wrote it, and whether an agent did (an AI-written note says so on the board and to other agents).
  author_id text not null,
  author_name text not null,
  ai_written boolean not null,
  created_at timestamptz not null,
  -- The latest edit (the same as created_at until someone edits it).
  revision integer not null check (revision >= 1),
  updated_at timestamptz not null,
  updated_by text not null,
  updated_by_name text not null,
  updated_ai boolean not null,
  removed_at timestamptz
);
create index fleet_machine_notes_machine on fleet_machine_notes (machine_id);

-- Every text a note has had, the current one included (revision n is the text the note held after its n-th write).
create table fleet_machine_note_revisions (
  note_id text not null references fleet_machine_notes (id) on delete cascade,
  revision integer not null check (revision >= 1),
  body text not null,
  edited_by text not null,
  edited_by_name text not null,
  ai_written boolean not null,
  edited_at timestamptz not null,
  primary key (note_id, revision)
);
