-- A chat's own supervisor protections (2026-12-10;
-- src/api/contract/code.ts › CodeSession.protections; ../supervisor/protections.ts › chatProtectionLayer). A JSON object
-- of the switches this chat set (a key absent follows the project, then the organisation, then on). A subagent's
-- session takes its parent's for each switch it did not set itself.
alter table agent_sessions add column protections text not null default '{}';
