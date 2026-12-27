-- The spend tripwire's rules (spend tripwire research 2026-12-02, owner-approved): one tripwire per organisation that
-- trips on BILLED spend over a rolling window, against a fixed amount. The 4x-the-normal-rate rule tripped on any
-- billed work above its floor (the normal rate of an organisation that mostly runs $0 local models is near zero), so
-- it stays only for an organisation that set it on purpose (`relative`).
--
--   rules                 the windows and their amounts, as JSON [{id, windowMinutes, maxUsd, enabled}]; null: the
--                         defaults ($15 in any 15 minutes, $40 in any 60 minutes; ./repo.ts › DEFAULT_RULES)
--   resume_grace_minutes  after an admin resumes, the wire does not trip for this long, and from then on counts only
--                         spend after the resume (what the admin let go on is never counted twice)
--   relative              the old rule (factor x the normal rate, above the floor) is checked too; set when the old
--                         settings are saved (`PUT /v1/spend-tripwire` with factor, floor, window or baseline)
--
-- Each trip keeps what tripped it: the rule (null for the relative one), the billed and the equivalent spend in its
-- window, who spent it (`contributors`: ids, labels and dollars, no prompt) and the live turns it stopped.
alter table spend_tripwire_settings add column rules jsonb;
alter table spend_tripwire_settings add column resume_grace_minutes integer not null default 30
  check (resume_grace_minutes between 0 and 1440);
alter table spend_tripwire_settings add column relative boolean not null default false;

alter table spend_tripwire_trips add column rule jsonb;
alter table spend_tripwire_trips add column billed_usd numeric;
alter table spend_tripwire_trips add column equivalent_usd numeric;
alter table spend_tripwire_trips add column contributors jsonb not null default '[]';
alter table spend_tripwire_trips add column stopped_turns jsonb not null default '[]';
alter table spend_tripwire_trips add column grace_until timestamptz;
