-- Client-hosted sessions (A2.3; ../client-host.ts): where a session's tools run. `server`: the project's own host on
-- the hub (its sandbox). `client`: the person's machine (the CLI, the desktop app's local folders); the hub sends each
-- call as a `tool.request` and waits for `submitCodeToolResult`. Fixed when the session starts.
alter table agent_sessions
  add column tool_host text not null default 'server' check (tool_host in ('server', 'client'));
