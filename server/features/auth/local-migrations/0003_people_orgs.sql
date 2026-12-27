-- People and organisations (accounts phase 2, 2026-12-02). Organisations have fixed roles (owner, admin,
-- member, guest; their permissions are the contract's BUILT_IN_ROLE_PERMISSIONS, never stored). Every person has a
-- personal organisation they own; the first person (the admin made at onboarding) owns the one the app was seeded
-- with. A disabled person keeps their rows and can no longer act (server/core/auth/person.ts).
--
-- The first person (the owner of this install) is always this app's admin, as they always were
-- (server/core/auth/person.ts); onboarding (0002) also writes their server_admins row.

alter table users add column disabled_at timestamptz;

create table org_members (
  org_id uuid not null references orgs(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role_id text not null check (role_id in ('owner', 'admin', 'member', 'guest')),
  created_at timestamptz not null default (now()),
  primary key (org_id, user_id)
);
create index org_members_user on org_members (user_id);

insert into org_members (org_id, user_id, role_id)
values ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', 'owner');
