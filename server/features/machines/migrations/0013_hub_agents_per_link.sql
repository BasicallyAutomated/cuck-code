-- Accounts phase 4b (2026-12-04): this app may be paired with several hubs (../../app-link/migrations/0010), and
-- each hub's agents are its own: one row per hub link and agent id, so the same agent id offered by two hubs is two
-- machines, and one hub's offer (or its unlinking) never retires another's agents. The rows made before this are the
-- first link's ('link'); their machine ids do not change (../hub-agents.ts › hubMachineId). Both dialects (L.8); the
-- table is rebuilt because SQLite cannot change a primary key.
create table machine_hub_agents_next (
  link_id text not null default 'link' check (length(link_id) between 1 and 64),
  agent_id text not null check (length(agent_id) between 1 and 128),
  machine_id text not null unique references machines (id) on delete cascade,
  merged boolean not null default false,
  own_host boolean not null default false,
  max_level text not null check (max_level in ('none', 'sandbox', 'direct', 'full')),
  routes jsonb not null default '[]',
  online boolean not null default false,
  notes jsonb not null default '[]',
  offered_at timestamptz not null,
  business_id text check (business_id is null or length(business_id) between 1 and 128),
  primary key (link_id, agent_id)
);
insert into machine_hub_agents_next (link_id, agent_id, machine_id, merged, own_host, max_level, routes, online, notes,
    offered_at, business_id)
  select 'link', agent_id, machine_id, merged, own_host, max_level, routes, online, notes, offered_at, business_id
  from machine_hub_agents;
drop table machine_hub_agents;
alter table machine_hub_agents_next rename to machine_hub_agents;
