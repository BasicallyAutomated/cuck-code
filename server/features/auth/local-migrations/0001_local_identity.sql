-- Local mode's identity (server/features/auth/local.ts): the ONE person and their one organisation, in the same
-- shape as the auth and orgs modules' tables (a subset of their columns), so every module that references `users` or
-- `orgs` migrates and queries the same way in both modes. Server mode never runs this file (the local module is not
-- in SERVER_MODULES); local mode never runs auth's or orgs'.

create table users (
  id uuid primary key default (gen_random_uuid()),
  email text not null,
  email_normalized text not null unique,
  display_name text not null,
  email_verified_at timestamptz,
  avatar_url text,
  onboarding_completed_at timestamptz,
  created_at timestamptz not null default (now()),
  updated_at timestamptz not null default (now())
);

create table orgs (
  id uuid primary key default (gen_random_uuid()),
  name text not null check (length(name) between 1 and 80),
  avatar_url text,
  personal boolean not null default false,
  settings jsonb not null default '{}',
  member_count integer not null default 1,
  created_at timestamptz not null default (now())
);

-- The fixed ids are the guard's (local.ts LOCAL_USER_ID, LOCAL_ORG_ID): there is no other person to be.
insert into users (id, email, email_normalized, display_name, email_verified_at)
  values ('00000000-0000-4000-8000-000000000001', 'you@localhost', 'you@localhost', 'You', now());
insert into orgs (id, name, personal)
  values ('00000000-0000-4000-8000-000000000002', 'Personal', true);
