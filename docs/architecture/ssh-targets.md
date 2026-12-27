# SSH targets: network hardware without agents

Routers, NAS and hypervisors run no agent, so they are reached as **SSH targets** through a paired machine
([machines](machines.md)), with the same levels, leases and kill switch (ledger A6.1, A6.2; DESIGN § Phases 6). The
credential is one of the project's secrets ([A3.14](machines-on-a-worker.md#secrets-on-a-worker-a314s-worker-leg)) that the AI never
sees, and the device's host key is pinned when the target is added.

| Piece           | Where                                   | What it does                                                                                                              |
| --------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| The worker line | `packages/cli/src/worker/ssh.ts`        | the shell line the worker runs: the key in a throwaway agent, the pinned host key, strict options                         |
| The agent tools | `packages/agent-runtime/src/tools/ssh/` | `list_ssh_targets`, `open_ssh_lease`, `ssh_read`, `ssh_run`; the reviewer's network-write screen                          |
| The module      | `server/features/ssh-targets/`          | targets, rules and levels, leases, commands, the audit, the kill switch, host-key scans                                   |
| Panel API       | `src/api/contract/ssh-targets.ts`       | `/v1/code/projects/:projectId/ssh-targets`: the targets a person sees and the managers' controls                          |
| The panel       | `src/features/code/views/ssh-targets/`  | the Code tab's Network side-bar panel (a lazy chunk), with its catalog `src/copy/en/sshTargets.ts` <!-- feature: code --> |

## Levels and what a read is

`none < read < write`. Whoever added a target holds `write`; anyone else starts at `none`; a GRANT (everyone, an
organisation, a person) raises them, a DENY takes its level and everything above away, for the owner too; a target
that is off gives nobody anything. A command is a **read** only when it starts with one of the target's read commands
(`show`, `uptime`, `zpool status`, set by whoever added it) and carries no shell syntax (`; | & > < $ ` and quotes, a
glob, a newline); anything else is a **write**. The hub classifies every command; the tool the agent called only says
how it was sent, and a "read" that is not one is refused, never run as a write.

## Leases, the audit and the kill switch

A lease is one person (or their agent session) using one target at `read` or `write`, for at most 8 hours. It rides
a **Direct** lease on the worker the target is reached through, so that machine's panel shows it and its own kill
switch, DENY or revoke stops it too. A command needs an open, unexpired lease of **its own session**; without one it
is refused before anything is sent. The level is re-resolved per command (a new DENY takes effect at once, and ends
leases above it). Every command is written to `ssh_target_audit` **before** it is sent: read or write and the
program's name, never its arguments, output or the credential; the outcome when it returns (`ok`, `failed`,
`host_key_mismatch`, `auth_failed`, `unreachable`, `killed`, `error`). The **kill switch** ends every lease on a target
the caller may end: running commands are aborted (the worker kills the ssh process tree, the device's terminal hangs
up and its process stops) and the worker lease ends.

## The gate: reads run, writes go to a person

`ssh_read` is a read: it runs without asking in every mode. `ssh_run` and `open_ssh_lease` are actions and go through
the gate; in `auto` the reviewer's first screen (`networkWriteScreen`, before any model) escalates **every** SSH write
and every request for a write lease to the person, whatever the reviewer's model would say: network hardware can cut
the network off, and a screen cannot be talked round.

## The credential and the host key

The credential is an OpenSSH private key in the project's secrets, named on the target. It is opened only when a
command is handed to the worker, for the person running it (their rights at that moment), and sent in the call's
`env` under a carrier name that is not secret-shaped; the command line names the carrier only. On the worker the key
goes into a throwaway `ssh-agent` that lives only as long as the command, so it never touches the worker's disk, and
only that key is offered (`IdentitiesOnly` with its public half; the worker's own keys and agent are never used). The
output is scrubbed of the key and each of its lines (`[secret:NAME]`) before anyone sees it, and the server's log
censoring holds them too.

The **host key** is pinned: the only known-hosts file `ssh` reads holds exactly the pinned key under a fixed alias,
with `StrictHostKeyChecking=yes`, the global file and `~/.ssh/config` ignored and the algorithms limited to the
pinned key's type. A device presenting another key is refused before anything runs on it, audited
(`host_key_mismatch`), and logged as an event with the presented fingerprint. Adding a target takes a key the person
confirmed: a scan through the worker (`ssh-keyscan`, shown as fingerprints) or a pasted public key; nothing is
trusted on first use. A worker needs OpenSSH's `ssh`, `ssh-agent`, `ssh-add` and `ssh-keyscan`.

**verify-ssh-targets** (`node scripts/verify/ssh-targets.ts`, through `heavy`, with `CC_SSH_TARGET=$RIG_SCRATCH`: the
disposable VM only, rolled back afterwards) runs `verify-ssh-targets.test.ts` and `verify-ssh-levels.test.ts` (a real
engine and an in-process `cuck worker` SSHing to the VM; Postgres before L.13), the worker line and gate suites and the levels
unit suite, then 8 source mutants (the key on the command line, output not scrubbed, host-key checking off, every
command a read, the lease's level not checked, the reviewer's screen removed, a kill switch that ends nothing, any
lease of the person serving any session); each must fail a suite. The panel's API: panel.test (archived with server mode).

## In the app (L.8)

The tables are plain SQLite (`server/features/ssh-targets/migrations/0001_ssh_targets.sql`; the service checks the
credential name's pattern), the app has no organisations to match rules against, and the module is in `LOCAL_MODULES`. Proof: `server/features/ssh-targets/ssh-targets-local.test.ts`
(adding needs Direct on the worker and the credential's name; a lease rides a Direct worker lease; a DENY, the kill
switch and off end leases; the events). The credential is a project secret, whose store runs in the app since L.7;
`panel.test.ts` and the two verifies were written for Postgres and have not been re-run on the engine since.

## Not built yet

- Password credentials (keys only today; a password needs `SSH_ASKPASS` on the worker).
- An interactive SSH shell (a terminal) on a target; per-command reads beyond prefixes (a device's own read-only
  role, where it has one, is the stronger answer).
- The Rust worker (`tool-host`) runs the same `cmd.run`, but it has not been proven against a target.
