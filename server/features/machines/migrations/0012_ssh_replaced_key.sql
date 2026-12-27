-- Replace key (2026-11-30, docs/architecture/ssh-machines.md § Replacing the key): after an SSH machine's
-- credential is replaced, the public line (`ssh-ed25519 AAAA…`, no comment) of the key it signed in with BEFORE, while
-- its line may still be in the account's authorized_keys. Its owner removes that line (over a connection made with the
-- new key, which proves the new one works) or keeps it; either clears this. Public only: never a private key. Both
-- dialects (L.8).
alter table machine_ssh add column replaced_public_key text;
