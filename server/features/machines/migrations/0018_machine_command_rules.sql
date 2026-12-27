-- A machine's own command rules (2026-12-21; ../service.ts › setCommandRules). JSON `{ "lifted": [...], "deny": [...] }`: the built-in deny
-- patterns (packages/tool-host/src/policy/commands.ts › DEFAULT_DENY_PATTERNS) its owner turned off on it, and its own
-- patterns on top. Every command on the machine over SSH gets them. Both dialects (L.8).
alter table machines add column command_rules text not null default '{"lifted":[],"deny":[]}' check (length(command_rules) <= 20000);
