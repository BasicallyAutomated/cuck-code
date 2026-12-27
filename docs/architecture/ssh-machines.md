# SSH machines: machines reached over plain SSH

A machine the app reaches over SSH from the engine itself: no pairing, nothing of ours installed on it (only sshd,
a POSIX shell and, for the git tools, git). Add one in Fleet › Machines › **Add an SSH machine**; it is then a
machine like a paired worker: the same list, ceiling, leases, tool audit, kill switch and revoke
([machines](machines.md)). A session can run its tools there (Runs on), and an agent can run one command there
(`run_on_machine`).

Not to be confused with [SSH targets](ssh-targets.md): those are per-project devices (routers, NAS shells) reached
through a PAIRED worker, with read and write levels. SSH targets are unchanged by this.

| Where                                                                   | What                                                                                          |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `packages/tool-host/src/ssh/host-key.ts`                                | the pure pinning pieces (parse, fingerprint, valid host/user/port, quoting), shared           |
| `server/features/machines/ssh/connection.ts`                            | one pinned `ssh2` connection: the host-key check, 8 channels at once, keepalives              |
| `server/features/machines/ssh/fs.ts`                                    | the files over SFTP, with the symlink half of confinement                                     |
| `server/features/machines/ssh/script.ts`                                | the fixed wrapper every command runs in (env and command on stdin, its own group)             |
| `server/features/machines/ssh/processes.ts`                             | commands, git, terminals over exec channels; the group kill                                   |
| `server/features/machines/ssh/host.ts`                                  | `createSshToolHost`: `createToolHost` over that backend                                       |
| `server/features/machines/ssh/scan.ts`                                  | reading host keys to confirm; the probe (whoami, uname, git, SFTP, the folder)                |
| `server/features/machines/ssh/service.ts`                               | `SshMachines`: add, test, change, re-pin, the sealed credential, the pooled connection        |
| `server/features/sessions/on-machine.ts`                                | a session placed on an SSH machine (its tools there, its turns here)                          |
| `src/features/fleet/machines/AddSshMachineDialog.tsx`, `SshDetails.tsx` | the add dialog and the card's SSH part <!-- feature: fleet -->                                |
| `src/features/fleet/machines/ReplaceSshKeyDialog.tsx`                   | Replace key; `SshCredentialFields.tsx` the credential fields both ask <!-- feature: fleet --> |

## One protocol implementation, one more backend

Every agent tool is implemented once, in `createToolHost` (packages/tool-host/src/host/dispatch.ts): validation, the
root-relative paths, the permission gate, limits, timeouts, cancellation and the audit. An SSH machine only supplies
the small `HostBackend` under it (types.ts): files, processes, git, checkpoints, tests, a PTY and `sys.stats`. So the
gate, the review of edits and every tool's semantics are the same as on the project's own host, and the SSH host is
checked by the same conformance suite (`packages/tool-host/conformance/suite.ts`), run against a real OpenSSH server
(`server/features/machines/ssh/conformance.real.test.ts`).

## Adding one

1. Name, host, port, user, the folder where projects live (absolute), and how far the app may use it (Direct or
   Full; Sandbox is not offered: there are no containers).
2. The credential, one of:
   - **a key made here** (`POST /v1/machines/ssh/keys`, ed25519): only its public line is answered, to put in the
     account's `authorized_keys`; the private half stays in the engine's memory until the add seals it;
   - **a pasted OpenSSH private key**, with its passphrase when it has one;
   - **a project secret** holding a private key, by name: opened at each connect through the project-secrets
     resolver (A3.14), never stored here.
3. **The host key:** "Read its host key" connects once per key type, records the key the server presents and refuses
   it (no credential is sent on a scan); the person picks the fingerprint they recognise, or pastes the key. Nothing
   is trusted on first use.
4. **Test connection** signs in and runs `whoami`, `uname -sm`, `git --version`, checks SFTP and resolves the folder.
   The add runs the same test again and saves only when it passes.

Storage: a `machines` row (`ssh-<uuid>`, no device key, `tool_host_version` `ssh`, `sandboxes` false,
`fingerprint` `ssh:<host key fingerprint>`) and its `machine_ssh` sidecar (migration `0007_ssh_machines.sql`). The
credential is sealed (AES-256-GCM) under the app key purpose `ssh-machines`, the machine id as the AAD, never answered
by any route, never logged (`LOG_REDACT_PATHS`), and the routes that carry one are never replayed under an
Idempotency-Key. Revoke wipes it.

## Replacing the key

Replace key (2026-11-30) changes the CREDENTIAL the app signs in with, not the server's host key (that is
, below). It is the machine's OWNER's only (not a server admin's: it signs in as, and may write,
the account's own authorized_keys), each step its own button and its own machine event:

1. **The new credential:** a key made here (its public line shown with a copy button), a pasted private key, or a
   project secret, as at the add (`SshCredentialFields`). A key made here is held 30 minutes, as at the add.
2. **Optionally, install it** (`POST /v1/machines/:id/ssh/authorized-keys`, `machine.ssh.key.installed`): its public
   line is appended to `~/.ssh/authorized_keys` (made 700/600 when missing; `$HOME` as sshd sets it) over a
   connection made with the CURRENT credential, unless a line with that key (matched as a whole field) is there
   already. A server whose sshd reads another `AuthorizedKeysFile` (OPNsense keeps keys in its config) still fails
   the test below: add the key there by hand.
3. **Test it** (`POST …/ssh/credential-test`, `machine.ssh.key.tested`): signs in with it and probes, against the
   pinned host key and folder. Nothing changes.
4. **Switch** (`PATCH …/ssh { credential }`, `machine.ssh.credential` with the old and new fingerprints): tested
   again first; a failed test keeps the old credential and answers `ssh_<problem>`, shown in the dialog. Saved, the
   key it signed in with until then (its public line only; migration `0012_ssh_replaced_key.sql`) is the machine's
   `replacedKey`.
5. **Remove the old key, or keep it** (`POST …/ssh/replaced-key`, `machine.ssh.key.removed` / `.kept`): after a
   confirmation, every line holding the old key is removed from `~/.ssh/authorized_keys` over a connection made with
   the NEW credential (so it is proven first; refused if it is the same key), through a temp file renamed over it.
   Keep it when something else still signs in with it.

## Transport: `ssh2`, pinned

The engine is the SSH client (the `ssh2` library), not the system `ssh`: the key byte-compare happens in
`hostVerifier`, the private key never touches a disk, one connection carries many channels on every engine OS
(Windows' OpenSSH has no ControlMaster), SFTP is binary safe, and no `ssh` binary is needed.

- **The pin:** the presented key must equal the stored blob byte for byte, and only the pinned key's own algorithms
  are offered (`ssh-ed25519`; an RSA key only as `rsa-sha2-512/256`). A different key fails the connection BEFORE any
  credential is sent (`host_key_changed`, with the presented fingerprint), on every connect, until a person re-pins
  it: the card says "Host key changed", shows the fingerprint it now presents, and "Pin the new key" reads the key
  again and pins only that fingerprint, after a confirmation. The machine is tested with it first: a failed test
  answers its own code (`ssh_<problem>`, its own sentence, never "this changed somewhere else"), and a folder gone
  with a rebuilt machine (`ssh_no_folder`, naming it) opens a dialog that creates it there (`createFolder`, a
  `mkdir -p` as the machine's account on the test's own connection) or takes another folder, then pins.
- Only the credential given is used (`authHandler: ['publickey']`): never the engine's own keys or agent.
- At most 8 channels at once (sshd's `MaxSessions` is 10), the rest queued; keepalive 15 s, two missed and the
  connection is dead. One pooled connection per machine while anything uses it, closed after a minute idle.

## Files: SFTP, confined

`SshFs` resolves every path component by component with `lstat` and `readlink`, exactly as the Node host does: a link
is followed where the operation follows links, its target resolved as the kernel would, and the result must stay
under the folder's real path, or the call fails `outside_root`. `..`, an absolute path elsewhere, a symlink out, and
writing through a dangling link out are all refused; the file outside is never touched. Recursive delete is
`rm -rf` on the confined path (SFTP has none).

## Commands: the fixed wrapper

Every command is ONE exec channel running the same fixed script (`script.ts` `RUN`), so nothing the agent or a
person wrote is on the wrapper's remote argv:

- the environment, the folder and the command come on stdin as `sh` assignments, each value written as `printf`
  octal escapes (never parsed), then the command's own stdin. The secret carriers (`CC_SV_<n>`) ride there too;
- the login environment sshd made is cut to the base names (PATH, HOME, USER, the locale…): `SSH_CONNECTION`,
  `SSH_AUTH_SOCK` and the rest are unset; the engine's own environment never travels;
- `setsid` (or `set -m` where there is no `setsid`) gives the command a process group; its first stderr line is
  `PGID <n>`, written by the job itself before it becomes the command, and stripped. A cancel, a timeout, the output
  limit or the kill switch sends `kill -TERM` and then `kill -KILL` to that group over a second channel, so the whole
  remote tree dies, and the wrapper kills what is left of the group when the command exits. Debian's and Ubuntu's
  `/bin/sh` is dash: it turns `set -m` off with no tty and its `kill` refuses `--`, so neither is relied on there.

git runs as `git -C <folder> …` through the same wrapper (`NodeGit` and `GitCheckpoints` with a `GitSpawn`), so
checkpoints are hidden refs in the machine's own repository. Tests use `NodeTestAdapter` with the machine's paths.
Terminals are PTY exec channels running the account's login shell in the folder. `sys.stats` reads the machine's /proc.

## Sessions on an SSH machine

The session's Runs on control offers the SSH machines the app may use at Direct or Full. Chosen, the session's turns
still run here (this app's engine and models), and its TOOLS run on the machine in its folder or a folder inside it:

- `agent_sessions.runs_on` holds `{ kind: 'machine', machineId, name, folder }` (a peer's record has no `kind`);
- each turn opens a Direct lease FOR the turn (`MachinesService.openSshSession`) and ends it with the turn, so the
  panel shows it and the kill switch and revoke stop it; every call is audited before it runs;
- the host is in process (`inProcessToolHost`), so the session's permission mode and its asking work exactly as on
  the project's own host: an edit the mode asks about is the same card to accept or reject;
- commands receive the project's secrets by name at the moment each goes out (`workerSecretsToolHost`), and every
  result is scrubbed of them (`redactingToolHost`);
- a machine that is unreachable, or whose host key changed, refuses every tool call of the turn with the reason
  (the agent is told it, and says so); nothing falls back to this computer. The local engine's hosting carries this
  placement too (`machineHost` in `localHosting`, pinned by `hosting-machine.test.ts`): without it a moved session's
  tools ran in the project's own folder here.

`run_on_machine` (packages/agent-runtime/src/tools/machines) runs one command in a lease of its own, gated by the
session's mode like any command; `list_machines` says how each machine is reached (`reachedBy`), an SSH
machine's folder, what each can run (`modes`: `tools`, `shell`), whether a tool call needs `folder`
(`toolsNeedFolder`) and why a machine takes no tool calls (`noToolsBecause`). A machine with no `tools` mode (an
AutoHUB agent without the tool-host worker) runs the command as a shell, asked about as a shell
([machines](machines.md#autohub-agents-as-machines-local-mode-l20)).

## The panel and its API

`MachineEntry.ssh` carries the host, port, user, how it signs in, the pinned key, a generated key's public line, the
folder, the state (`reachable`, `unreachable`, `host_key_changed`), the problem and the presented fingerprint.
Online means a pooled connection is open, or the last probe passed within five minutes; the list redoes a stale
probe in the background. An agent acts on its answer at once, so `list_machines` and a session placed on the machine
redo a stale probe first and wait up to 4 s for it (`SshMachines.reachability`, sharing the background run): a pass
is online, one still running answers the last probe, a failure answers why (`notConnectedBecause`). Endpoints: `POST /v1/machines/ssh/keys`, `POST /v1/machines/ssh/host-keys`,
`POST /v1/machines/ssh/test`, `POST /v1/machines/ssh`, `PATCH /v1/machines/:id/ssh` (folder, credential, re-pin,
`createFolder`; its owner's or a server admin's; tested first, a failed test answered `ssh_<problem>` with 409),
`POST /v1/machines/:id/ssh/test`, and Replace key's `POST /v1/machines/:id/ssh/credential-test`, `…/authorized-keys`
and `…/replaced-key` (its owner's). The ceiling, kill switch, revoke, `runMachineCommand` (a tool call,
or a shell at Full) are every machine's.

## What it does not do (the honest fallback)

- **No journal or resume.** A dropped connection fails the calls in flight (`internal: the SSH connection
dropped`); they are never re-sent, so nothing runs twice. Their process groups are killed when the machine is
  reached again; after an engine restart they may be left running.
- **No containers (Sandbox) and no job limits.** No enforcement is announced; Direct commands are uncapped, but the
  kill switch works.
- **Not in v1:** sync/collect and lanes (the session works in place in the machine's checkout), port forwarding for
  previews and game servers, screenshots, language servers, Code-tab project terminals, the project's instructions
  read from the machine's folder (they come from the project here).
- **No live file watching:** edits someone makes on the machine are seen at the next read; `baseEtag` catches a
  conflicting write.
- **Confinement over SFTP is check-then-act**, so a process on the machine renaming things in between is not
  stopped. At Direct the same account can reach those files with a command anyway.
- **POSIX machines only** (refused at the test when `uname` is not a POSIX one), and SFTP must be enabled.
- SSH machines are this app's: they are not offered to AutoHUB.

## Proofs

- `server/features/machines/ssh/script.test.ts`: the wrapper under the local shell (values never parsed, the
  environment cut, the folder, stdin, exit code, the group kill; negative controls).
- `server/features/machines/ssh/ssh-host.real.test.ts`: against a real unprivileged sshd: the pin (a changed key
  refused before the credential, with what it presented; the right key connects), confinement (`..`, absolute,
  symlink out, dangling link out, a command's folder; the control reads the file without it), every tool over SSH,
  the tree kill, and a secret never on a remote command line.
- `server/features/machines/ssh/conformance.real.test.ts`: the tool-host conformance suite over SSH.
- `tests/unit/features/fleet/ssh-machines.test.tsx`: the add dialog against the mock backend. <!-- feature: fleet -->
- `server/features/machines/ssh/verify-ssh-machines.real.test.ts` also replaces the key against the real sshd (its
  sessions on a throwaway HOME): a key not yet authorized fails its test and the switch keeps the old one; installed
  once, tested, switched; the old line removed over the new key; a command runs with the new key, the old one is
  refused; each step an event. Mutants `switch-untested` and `old-key-kept` in `verify-ssh-machines-mutants.sh`.
- `tests/unit/features/fleet/ssh-replace-key.test.tsx`: Replace key and the old key's removal. <!-- feature: fleet -->
- `tests/unit/features/fleet/ssh-repin.test.tsx`: a re-pin that finds the folder gone asks to create it or for another
  folder, then pins; any other failed test shows its own sentence. <!-- feature: fleet -->
