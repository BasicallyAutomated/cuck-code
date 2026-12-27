-- Accounts phase 5 (its walk, 2026-12-07; ../hub-agents.ts): the same hub paired again gets its agents' machines
-- back. A hub that is not the first link hashes its link id into its agents' machine ids, and pairing it again gives
-- it a new link id: the agents came back as new machines, and the people assigned to them (an admin's by hand), their
-- ceilings and notes stayed on the old, revoked ids. Each row says which machine an agent of the hub at `hub_url`
-- (app_links.hub_url, as pairing normalizes it) was made as; it outlives the link and its `machine_hub_agents` row.
-- Keyed by the hub's address, never by the agent id alone: another address with the same agent id is another hub and
-- never gets it. Filled as each hub offers its agents (no backfill: app_links is the app-link module's table, and every
-- linked hub offers its agents again when it connects). Both dialects (L.8).
create table hub_agent_history (
  hub_url text not null check (length(hub_url) between 1 and 2000),
  agent_id text not null check (length(agent_id) between 1 and 128),
  machine_id text not null references machines (id) on delete cascade,
  primary key (hub_url, agent_id)
);
create index hub_agent_history_machine on hub_agent_history (machine_id);
