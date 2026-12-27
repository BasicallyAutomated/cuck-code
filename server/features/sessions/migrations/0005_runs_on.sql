-- Where a session's turns run (L.23, the LAN swarm; ../runs-on.ts): null here, else a paired peer's engine, as JSON
-- text: `{ instanceId, name, engine, folder, engineSessionId, state, reason }`. The transcript, approvals and ledger stay
-- in this instance's own tables; only the lease, the tool calls and the session's events cross.
alter table agent_sessions add column runs_on text;
