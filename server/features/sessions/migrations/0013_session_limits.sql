-- What a session may use (2026-11-26, and;
-- src/api/contract/code.ts › CodeSession.commands / machinesOff; ./limits.ts).
--   `commands`      how the session's commands run on this machine: `sandbox` (bubblewrap, no network),
--                   `sandbox-net` (bubblewrap with the network), `free` (no sandbox); null for the default
--                   (`sandbox-net`). A machine that cannot make the sandbox, or LOCAL_SANDBOX=off, runs them directly.
--   `machines_off`  a JSON array of machine ids the person turned off for this session: every machine is on until
--                   it is unticked. The machines tools never list, run on or copy to one of them.
-- A subagent's session takes its parent's (the nearest set `commands`, every ancestor's `machines_off`).
alter table agent_sessions add column commands text check (commands is null or commands in ('sandbox', 'sandbox-net', 'free'));
alter table agent_sessions add column machines_off text not null default '[]';
