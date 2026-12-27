-- The tool library (A5.6; DESIGN § One agent runtime, tier 4 "Promotion"): tools an agent wrote for itself in a
-- session (A2.9), promoted by a person who reviewed their code to the PROJECT's library or the ORGANISATION's.
--
-- Every promotion is a new VERSION row; nothing is overwritten, so a session can always say which version it ran.
-- A row keeps the script exactly as reviewed and its SHA-256, the reviewer and what they checked. Sessions are
-- offered the newest version of each name, and it runs as a written tool does: only in the project's sandbox.
-- Row-level security keeps project rows to whoever can see the project and organisation rows to its members.

create table code_tool_library (
  id uuid primary key default (gen_random_uuid()),
  scope text not null check (scope in ('project', 'org')),
  project_id uuid references code_projects (id) on delete cascade,
  org_id uuid references orgs (id) on delete cascade,
  name text not null check (length(name) between 3 and 41),
  version integer not null check (version >= 1),
  description text not null check (length(description) between 10 and 2000),
  language text not null check (language in ('node', 'python', 'sh')),
  input_schema jsonb not null,
  script text not null check (octet_length(script) between 1 and 65536),
  script_sha256 text not null check (length(script_sha256) = 64),
  reviewed_by uuid references users (id) on delete set null,
  reviewer_name text not null,
  review_note text not null check (length(review_note) between 10 and 2000),
  promoted_from_session text,
  created_at timestamptz not null,
  check ((scope = 'project') = (project_id is not null)),
  check ((scope = 'org') = (org_id is not null))
);
create unique index code_tool_library_project_version on code_tool_library (project_id, name, version) where scope = 'project';
create unique index code_tool_library_org_version on code_tool_library (org_id, name, version) where scope = 'org';
