-- Personalization (src/api/contract/agents.ts `Personalization`): what the assistant should know about the person,
-- how it should answer, and whether memory is on for the whole account. Only what was ever changed is stored.
alter table user_settings add column personalization jsonb not null default '{}';
alter table user_settings add column personalization_updated_at timestamptz;
