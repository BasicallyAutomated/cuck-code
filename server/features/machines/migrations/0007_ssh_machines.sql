-- SSH machines (docs/architecture/ssh-machines.md): machines the app reaches over plain SSH, with nothing of ours
-- installed on them and no pairing. Each is a `machines` row (`ssh-<uuid>`, no device key, `tool_host_version`
-- 'ssh', no sandboxes, `fingerprint` 'ssh:' + its host key's) on the same ceiling, leases, audit, kill switch and
-- revoke as every machine, plus this sidecar row: where it is, who signs in, the pinned host key, the folder its
-- projects live in, and its last probe.
--
-- The credential is SEALED (`credential_sealed`, AES-256-GCM under the app key purpose `ssh-machines`, the machine id
-- as the AAD): a pasted or generated private key, or the NAME of a project secret (opened at each connect, never
-- stored here). Revoke wipes it. Both dialects (L.8).
create table machine_ssh (
  machine_id text primary key references machines (id) on delete cascade,
  host text not null check (length(host) between 1 and 253),
  port integer not null check (port between 1 and 65535),
  username text not null check (length(username) between 1 and 32),
  auth_kind text not null check (auth_kind in ('generated', 'key', 'secret')),
  credential_sealed text,
  -- The generated key's public line (for authorized_keys); null for a pasted key or a secret.
  public_key text,
  host_key_type text not null,
  host_key_blob text not null,
  host_key_fingerprint text not null,
  -- The folder on the machine (absolute) its projects live in: a session works in it or in a folder inside it.
  folder text not null check (length(folder) between 1 and 1000),
  last_probe_at timestamptz,
  last_probe_ok boolean,
  -- Why the last probe failed: host_key_changed, auth_failed, credential_refused, unreachable, timeout, no_sftp,
  -- not_posix, no_folder (null when it worked).
  last_problem text,
  -- The fingerprint the machine presented when its host key was not the pinned one.
  presented_fingerprint text,
  created_at timestamptz not null
);
