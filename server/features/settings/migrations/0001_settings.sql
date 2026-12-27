-- Per-account records that follow the person to every device: the server-side settings (src/api/contract/settings.ts)
-- and the display preferences (src/api/contract/display-preferences.ts). One row per user, created on the first
-- change; until then the answers are the defaults. They belong to the person, not to an organisation.

create table user_settings (
  user_id uuid primary key references users (id) on delete cascade,
  -- Settings without `updatedAt`, only what was ever changed (the defaults fill the rest).
  settings jsonb not null default '{}',
  settings_updated_at timestamptz,
  -- DisplayChoices, only what was ever changed.
  display jsonb not null default '{}',
  display_updated_at timestamptz
);
