-- The morning brief (A2b.14; server/features/briefs): one page per person per local day, made at their morning
-- time, saying what finished overnight, what failed, what waits on them and what it cost, and a notification that
-- opens it. A person's own settings (whether, the local hour, the time zone) and their own briefs: nobody reads
-- another person's. `unique (user_id, day)` is the once-a-day rule: a restart, a second process or a retried job
-- finds the day's row and makes nothing.

create table brief_preferences (
  user_id uuid primary key references users (id) on delete cascade,
  enabled boolean not null default true,
  hour smallint not null default 7 check (hour between 0 and 23),
  time_zone text not null default 'UTC' check (char_length(time_zone) between 1 and 64),
  updated_at timestamptz not null
);

create table morning_briefs (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  -- The person's local day, YYYY-MM-DD, in the time zone they had when it was made.
  day text not null check (char_length(day) between 10 and 40),
  time_zone text not null,
  generated_at timestamptz not null,
  window_from timestamptz not null,
  window_to timestamptz not null,
  -- finished, failed, waiting (lists of entries), cost, quiet: the contract's MorningBrief without its envelope.
  content jsonb not null,
  notified_at timestamptz,
  unique (user_id, day)
);
create index morning_briefs_person on morning_briefs (user_id, generated_at desc);
