# Add an SSH machine (a machine reached over plain SSH, no pairing)

A machine the app uses over SSH from the engine, with nothing installed on it: a build box, a NAS with a shell, a
Raspberry Pi. How it works: [SSH machines](../architecture/ssh-machines.md). For a device the agent should only
send commands to through a paired worker (a router, a switch), use an [SSH target](../architecture/ssh-targets.md)
instead.

## Steps: as a person

1. **Prepare the machine:** an account for the app, sshd with SFTP enabled (its default sftp subsystem), a POSIX
   shell, and git if the agent should use the git tools. Pick the folder its projects live in (an absolute path).
2. **Fleet › Machines › Add an SSH machine:** its name, host, port, user and folder.
3. **The key:** "Make a key" (recommended) and add the public line it shows to `~/.ssh/authorized_keys` of that
   account; or paste an OpenSSH private key (and its passphrase); or choose a project secret that holds one.
4. **The host key:** "Read its host key", then pick the fingerprint you recognise (compare it with
   `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` on the machine), or paste the public key.
5. **Test connection:** it shows the user, the system, git and the folder, or what is wrong. Then "Add machine" (it is
   tested again and saved only when that passes).
6. **Use it:** in a session's header, Runs on › Move › the machine (its folder, or a folder inside it); or ask the
   agent to `run_on_machine`. Its ceiling (Direct, or Full for a shell and a terminal) is on its card.

When the machine's host key changes (a reinstall), its card says "Host key changed" with the new fingerprint, and
nothing connects until you check that fingerprint and choose "Pin the new key".

To change the key the app SIGNS IN with (its owner only), use "Replace key" on its card: make a key (or paste one,
or pick a project secret), optionally "Add it to authorized_keys" (appended over the current connection), "Test the
new key", then "Switch to the new key" (tested again; a failed test keeps the old key). The card then offers to
remove the old key's line from `~/.ssh/authorized_keys` (over the new key) or keep it
([Replacing the key](../architecture/ssh-machines.md#replacing-the-key)).

## Steps: changing how it works (code)

1. **A new credential kind:** `SshCredentialInput` and what `SshMachines` seals (`server/features/machines/ssh/service.ts`),
   `SshMachineCredential` (`src/api/contract/machines.ts`) and its zod schema (`src/api/worker/http/machines.ts`), the
   dialog's choices and their copy in every locale. Never return a private key or passphrase from any route; add its
   field names to `LOG_REDACT_PATHS`.
   The dialog: `src/features/fleet/machines/AddSshMachineDialog.tsx`. <!-- feature: fleet -->
2. **A new tool on SSH machines:** it is a backend piece under `createToolHost`
   (`server/features/machines/ssh/host.ts`); a new protocol tool is the tool host's, and the conformance suite says
   whether the SSH host keeps up.
3. **A new probe check:** `probeOn` (`server/features/machines/ssh/scan.ts`), a `ProbeProblem` and its words
   (`PROBE_MESSAGE`, the contract's `SshMachineProblem`, `machines.ssh.problem.*` in every locale).
4. Run `pnpm contract:openapi` after a contract change and `pnpm docs:gen` when the map moves.

## Tests to add

- A transport or host change: a case in `server/features/machines/ssh/ssh-host.real.test.ts` against the real sshd
  (`./testing/sshd.ts`), with a negative control, and the conformance suite (`conformance.real.test.ts`) still green.
- The wrapper (`script.ts`): `server/features/machines/ssh/script.test.ts`.
- The mock backend keeps what was added (`src/api/worker/mock/machines.ts`), for the dialog's and the card's tests.
- The dialog or the card: `tests/unit/features/fleet/ssh-machines.test.tsx`. <!-- feature: fleet -->
- Replace key: `verify-ssh-machines.real.test.ts` (the sshd's `ownHome`, never the person's authorized_keys) and
  `tests/unit/features/fleet/ssh-replace-key.test.tsx`. <!-- feature: fleet -->

**Done when:** `pnpm verify` is green, and `pnpm server:test server/features/machines/ssh` passes on a machine with
sshd (the real-server suites skip by name where there is none).
