-- A chat session's borrowed sandbox (A2.10; ./borrow.ts): the temporary sandbox a chat started the moment a request
-- needed one, on which runner, and the project it was handed to (null while it is still the chat's). The sandbox's
-- folder is a person-scope project folder named by `scratch_id`; handing it over makes a code project with that id,
-- so the project's sandbox IS the borrowed one, files and all. `session_id` is the chat's session (any store's).

create table agent_borrowed_sandboxes (
  session_id text primary key,
  user_id uuid not null references users (id) on delete cascade,
  scratch_id uuid not null unique,
  runner_id text not null,
  sandbox_id text not null,
  handed_project_id uuid references code_projects (id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null
);
create index agent_borrowed_sandboxes_user on agent_borrowed_sandboxes (user_id, created_at desc);
