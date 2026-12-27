-- The supervisor's protections (backlog supervisor-behavior-configurable, 2026-12-07): which of them a layer turns on or off, beside the same
-- layer's thresholds. Only the switches the layer set are kept (`{"loops": false}`); one left out falls back to the
-- organisation's row, then on. Every protection is on by default, so a layer that never set one changes nothing.
-- The keys: src/api/contract/supervisor-status.ts › SUPERVISOR_PROTECTION_KEYS.
alter table supervisor_thresholds add column protections jsonb not null default '{}';
