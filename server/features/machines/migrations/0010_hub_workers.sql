-- Hub-linked workers (2026-11-21; packages/sdk/src/hub/app-link/hub-workers.ts, docs/architecture/machines.md
-- § Hub-linked workers): every AutoHUB agent of the linked hub can be a BUILT-IN worker (the tool host inside the agent,
-- no CLI). The hub asks this app over the link for a single-use pairing code bound to one agent; a worker pairing with it
-- is accepted at once, at the lowest working ceiling, named after the agent's hostname, one machine per agent.
-- Both dialects (L.8).

-- How each machine was paired: a person's code (`cuck worker pair`, every row before this), a hub-minted code for a
-- built-in worker, or an L.20 lease code the app vouched for (server/features/machines/pairing.ts › vouchPairingCode).
alter table machines add column paired_via text not null default 'code' check (paired_via in ('code', 'hub', 'lease'));
-- The AutoHUB agent a built-in worker is (its Agent id: the id `hubMachines` calls `agentId`). One machine per agent:
-- re-pairing the same agent puts the new device key on THIS row (the old key stops working), never a second row.
alter table machines add column autohub_device_id text check (autohub_device_id is null or length(autohub_device_id) between 1 and 128);
create unique index machines_autohub_device on machines (autohub_device_id);
-- The agents already bound through a vouched lease code (L.20, their own `hub-<hash>` row with a key) were paired so.
update machines set paired_via = 'lease'
  where public_key is not null and id in (select machine_id from machine_hub_agents where merged = false);

-- A hub-minted code names its agent and the name the machine gets (the agent's hostname). Still kept only as its
-- SHA-256, one use, ten minutes (PAIRING_CODE_TTL_MS); at most one live code per agent (a new mint ends the older one).
-- `refused_reason` records why a pairing with this code was refused (shown as the agent's `refused` state), never the
-- code itself.
alter table machine_pairing_codes add column autohub_device_id text check (autohub_device_id is null or length(autohub_device_id) between 1 and 128);
alter table machine_pairing_codes add column machine_name text check (machine_name is null or length(machine_name) between 1 and 80);
alter table machine_pairing_codes add column refused_reason text check (refused_reason is null or length(refused_reason) between 1 and 40);
create index machine_pairing_codes_autohub_device on machine_pairing_codes (autohub_device_id);

-- A built-in worker's local-input sources, kept here because it has no CLI to keep them (src/api/contract/worktrees.ts
-- › DeviceInputSource): per machine and project, one folder holding the inputs and/or one folder per declared input,
-- absolute on the device. Checked against packages/tool-host/src/protocol/input-sources.ts when set; sent with each
-- `tree.create` to that device. `read_only` is recorded intent (the device only reads a source).
create table machine_input_sources (
  machine_id text not null references machines (id) on delete cascade,
  project_id uuid not null references code_projects (id) on delete cascade,
  root text check (root is null or length(root) between 1 and 1024),
  -- A JSON object: declared input path → folder on the device.
  paths jsonb not null default '{}',
  read_only boolean not null default true,
  updated_by uuid references users (id) on delete set null,
  updated_at timestamptz not null default (now()),
  primary key (machine_id, project_id)
);
