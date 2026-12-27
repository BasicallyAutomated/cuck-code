-- Governance of where information goes (A4b.1, A4b.2, A4b.4; DESIGN § Where information went, and blocking it):
--
--   ai_policies        an organisation's AI policy: the vendors and models its work may use, the strongest tier and
--                      a monthly spend ceiling. No row: the open policy. Written by its managers (org.manage).
--   governance_blocks  what an organisation or a project keeps its information from: an AI vendor, web search, a
--                      domain, a git remote, the package registries, the MCP connector, the Claude Code bridge. A
--                      block only ever narrows; an organisation's apply to every project of it.
--   data_trail         one row each time information left (or a block kept it in), from any surface: a session, a
--                      subagent, an automation run, memory extraction, a sandbox's egress proxy, the MCP bridge, the
--                      Claude Code engine, a push. It names the destination (vendor, host), never a prompt, a query,
--                      a path or a secret. Written only through server/features/governance/trail.ts.
--
-- A trail row outlives the project it names (no foreign key): a borrowed sandbox's scratch project has no row until
-- it is handed over, and its trail must not be lost. Rows older than 180 days are pruned by the writer.

create table governance_blocks (
  id uuid primary key default (gen_random_uuid()),
  scope text not null check (scope in ('org', 'project')),
  org_id uuid references orgs (id) on delete cascade,
  project_id uuid references code_projects (id) on delete cascade,
  kind text not null check (kind in ('ai-vendor', 'web-search', 'domain', 'git-remote', 'package-registry',
    'mcp-connector', 'claude-code')),
  value text not null default '',
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  check ((scope = 'org' and org_id is not null and project_id is null)
    or (scope = 'project' and project_id is not null and org_id is null))
);
create unique index governance_blocks_org_unique on governance_blocks (org_id, kind, value) where scope = 'org';
create unique index governance_blocks_project_unique on governance_blocks (project_id, kind, value)
  where scope = 'project';
