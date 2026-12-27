-- First-run onboarding (accounts plan, phase 1). The one person of this machine becomes the app's admin by setting
-- a display name, an email and a password. `password_hash` is the argon2id PHC string core/auth/password.ts makes;
-- `onboarding_completed_at` (0001) says onboarding is done. `server_admins` holds the app's admins, who hold the
-- server rights (core/auth/permissions.ts). Local mode's admin is always the fixed local person (LOCAL_USER_ID).

alter table users add column password_hash text;

create table server_admins (
  user_id uuid primary key references users(id),
  granted_by uuid references users(id),
  created_at timestamptz not null default (now())
);
