-- Which code projects a knowledge base serves: a code session in a linked project searches it with the read-only
-- `search_knowledge_bases` tool (../tool.ts). No foreign key to code_projects: this module migrates before the
-- projects module. A link to a project the person cannot see is never read (the tool checks the project first).
create table knowledge_base_projects (
  knowledge_base_id uuid not null references knowledge_bases (id) on delete cascade,
  project_id uuid not null,
  org_id uuid not null references orgs (id) on delete cascade,
  linked_at timestamptz not null,
  primary key (knowledge_base_id, project_id)
);
create index knowledge_base_projects_project on knowledge_base_projects (project_id, org_id);
