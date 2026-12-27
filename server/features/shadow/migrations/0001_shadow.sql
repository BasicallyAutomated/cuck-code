-- Shadow mode for automations (A5.11; server/features/shadow): where each trigger is (`shadow` decides and records,
-- `live` acts), who promoted it, and per event what it would have made beside what people actually did. A trigger
-- with no row acts (it was made before shadow mode, or where it does not run).
--
-- Both dialects (the shared subset). A trigger is its person's: the policies match `user_id` only.

create table automation_shadow (
  trigger_id uuid primary key references automation_triggers (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  mode text not null check (mode in ('shadow', 'live')),
  promoted_by uuid,
  promoted_at timestamptz,
  created_at timestamptz not null
);

-- One row per event the trigger saw in shadow: `would_have` is what it decided, `actual` what people did (null until
-- someone records it). Both are lists of the contract's CodeShadowEffect.
create table automation_shadow_events (
  trigger_id uuid not null references automation_triggers (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  event_key text not null,
  would_have jsonb not null,
  actual jsonb,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (trigger_id, event_key)
);
