# Files and SSH across the swarm

2026-11-25. Three agent tools answer it, all over the person's own machines
([machines](machines.md): paired workers, [SSH machines](ssh-machines.md), AutoHUB agents, [LAN swarm](lan-swarm.md)
peers), all inside the leases model: the machine's level decides, every call is in its lease audit.

| Piece           | Where                                                    | What it does                                                                                   |
| --------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `copy_files`    | `packages/agent-runtime/src/tools/machines/copy-tool.ts` | the tool: project → machine, machine → project, machine A → machine B                          |
| The copy engine | `packages/agent-runtime/src/tools/machines/copy.ts`      | `FileHost`, chunks, partials, resume, SHA-256 on both ends, the limits                         |
| `ssh`           | `packages/agent-runtime/src/tools/machines/ssh-tool.ts`  | one command on a machine named as ssh names it; `tty` for a terminal                           |
| Names           | `packages/agent-runtime/src/tools/machines/resolve.ts`   | a machine by id, name, display name, hostname or address; "did you mean …?"                    |
| Project side    | `server/features/machines/files/local.ts`                | the project folder on this disk, confined to it                                                |
| Machine side    | `server/features/machines/files/remote.ts`               | the same over a lease: `fs.read` by byte range, fixed POSIX scripts on `cmd.run`, a shell road |
| The port        | `server/features/machines/tool-port.ts`                  | `files`, `copyDirect`, `terminal`; the swarm's SSH around `run`                                |
| The swarm's SSH | `server/features/machines/swarm-ssh/service.ts`          | a key per command, authorized_keys on the targets, the bundle, the cleanup                     |
| ssh_config      | `server/features/machines/swarm-ssh/config.ts`           | a `Host` block per machine, both variants (relay, direct LAN), the pinned known hosts          |
| Machine scripts | `server/features/machines/swarm-ssh/scripts.ts`          | authorize, revoke, and the wrapper that sets a command's folder up and removes it              |
| The relay       | `server/features/machines/swarm-ssh/proxy.ts`            | `GET /v1/machines/ssh-proxy` on the worker gateway: a token's byte stream to a machine's sshd  |
| `ssh-proxy`     | `packages/cli/src/ssh-proxy.ts`                          | the ProxyCommand: direct LAN first, else the pinned gateway relay                              |

## copy_files

`copy_files({ from: { machine?, path }, to: { machine?, path }, exclude?, includeGit?, direct? })`. A machine is named
by anything `list_machines` shows (no `machine`, or `"project"`: the session's project). `to.path` is the path the
copied file or folder gets. `prepare` resolves the names before the gate, so the card reads `copy project:dist →
m_studio:/srv/app` and `machineOf` is the destination: a write on that machine, which Auto's reviewer reads as the
person's own (`mine:true`). Each end is a lease of its own at Direct (a sandbox maps only project folders), ended when
the copy ends; an SSH machine's end is its folder, another machine's the path's parent.

- **Streamed through this app** (any two ends): each file is read in chunks (512 KiB on a tool road, 24 KiB on a
  shell road) and appended to `<file>.cuck-part` at the destination. The whole file's SHA-256 is compared on both
  ends before the partial takes the file's name; a mismatch starts that file once more, then fails it by name.
- **Resumable:** the next copy of the same thing hashes the partial and as many bytes of the source; equal, it goes on
  from there. A file already there with the same size and hash is skipped. So Stop, a dropped worker or a sleeping
  machine is resumed by asking for the same copy again, which the failure message says.
- **Straight A → B** (`direct`, default on): A runs rsync (or tar over ssh) to B under the swarm's SSH below, then the
  streamed pass runs anyway, which skips every file whose hash already matches and mends any other. Without a road
  between them it streams, and the answer says why (`directSkipped`).
- **Limits:** 10,000 files and 2 GiB per call; `node_modules` always left out, `.git` unless `includeGit`; symlinks
  and empty folders are not carried; nothing at the destination is deleted. A machine written to needs a POSIX shell
  (`find`, `wc`, `head`, `tail`, `base64`, `sha256sum` or `shasum` or `openssl`): Windows is refused by name.

## ssh

`ssh({ machine, command, cwd?, timeoutMs?, tty? })`: run_on_machine's shell road under the name models know. A shell
where the machine has one and the person holds Full there (an SSH machine over SSH from here, an AutoHUB agent over
its own SSH); otherwise a Direct tool call in `cwd` (a paired worker has no SSH road and needs `cwd`). `tty` runs it
in a terminal (`MachineCommands.openTerminal`). An unknown name answers "did you mean …?" with the closest names.

## The swarm's SSH

A command that ssh-es, scp-s, rsync-s or git-pushes to another of the person's machines, run through `run_on_machine`,
`ssh` or `copy_files`' straight road, gets SSH set up for it alone (`SwarmSsh.prepare`, only when the command names
one of them after ssh/scp/rsync/sftp/git; any other command runs untouched):

1. **A key for that command,** ed25519, made here. Its private half reaches the machine A the command runs on in a
   temporary folder (mode 0700, file 0600) that the wrapper removes when the command exits; it is authorized nowhere
   once the command ends.
2. **authorized_keys on each target the command names,** through that target's own road at the person's level on
   it: its tool road in a Direct lease (an SSH machine's folder, else the newest folder a lease used there), or its
   shell road at Full. The line is marked `cuck-swarm:<id>:<end>` with `expiry-time` (OpenSSH 8.2+, so a key left
   by a crash stops by itself) and no agent or X11 forwarding; marked lines whose end passed are dropped each time.
   `root@<machine>` needs Full there (and `sudo -n` where the road is not root). The target answers its account, its
   sshd port and its host keys (an SSH machine's pinned key is used as pinned).
3. **The config** (`swarmSshConfig`): one `Host` block per machine with every name it answers to, `HostKeyAlias`,
   `IdentitiesOnly`, the command's own known hosts only, `StrictHostKeyChecking yes`, `BatchMode yes`; no `Host *`.
   Two variants: `proxy`, when A has this app's CLI, whose ProxyCommand `cuck ssh-proxy` tries the target's LAN
   address for 2 s and otherwise asks the worker gateway's relay; and `direct`, the LAN address only.
4. **The wrapper** (`wrapCommand`) makes the folder from the bundle (stdin on a tool road; a here-document on a shell
   road), puts `ssh`/`scp`/`sftp` wrappers (each `-F` the config) first on the PATH (rsync and git find them), runs
   the command and removes the folder. The person's own `~/.ssh` is never read or written on A.
5. **Cleanup** when the command's lease ends: the marked line is removed from every target and the relay's token ends
   (its open streams too).

**The relay** (`/v1/machines/ssh-proxy?m=<machineId>`, `Upgrade: cuck-ssh-proxy`, the token as a Bearer) is a peer
path on the worker gateway: the CLI pins the gateway's certificate before writing a byte, the token (random, held
here as its SHA-256) names the machines its command may reach, and the app dials that machine's sshd (its LAN
address, or an SSH machine's own host) and joins the streams, reading nothing. So a machine A that cannot reach B but
reaches this app gets to B through it.

**What AutoHUB would need** for a target only AutoHUB reaches (an off-LAN agent, no LAN address this app can dial): a
raw byte stream to the agent's own sshd (`127.0.0.1:22` on it), e.g. `lease.tcp.open { leaseId, port }` with numbered
`lease.tcp.data` frames both ways and `lease.tcp.close`, under a Full lease; the relay's dialer would then open that
instead of a TCP connection. Until then such a target is reached by `copy_files` streamed through this app (its shell
road), never by the swarm's SSH. The same stream would let an off-LAN worker's `ssh-proxy` ride the hub tunnel.

## Proof

- `server/features/machines/verify-copy-files.test.ts`: project → machine → project and A → B through this app over
  real Node tool hosts (every hash equal, excludes, the executable bit), a resumed copy that sends less than the whole
  (mutant: no resume, caught), a finished copy re-run sending nothing; negative controls: a byte flipped on the way is
  never named, a destination that refuses commands gets nothing.
- `server/features/machines/swarm-ssh/verify-swarm-ssh.test.ts`: the config's shape and the names authorized; then a
  real OpenSSH sshd as B, a real Node tool host as B's road, the gateway's real device-route handlers with the relay,
  and `sh` as A: `ssh beta …` through the relay (the stand-in tunnel counts it), rsync straight over the LAN, the key
  in B's authorized_keys only while the command runs, A's `~/.ssh` never made, the folder gone; negative control: the
  same command after cleanup is refused (mutant: cleanup that removes nothing, caught).
- `packages/agent-runtime/src/tools/machines/copy-tool.test.ts`: names resolved before the gate, a refused destination
  writes nothing, "did you mean", `ssh`'s roads, and find_tools finding copy_files.
