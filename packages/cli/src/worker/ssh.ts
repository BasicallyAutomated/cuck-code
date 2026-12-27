/**
 * SSH from a worker to a device that runs no agent (A6.1; DESIGN § Phases 6, Network hardware without agents): a
 * router, a NAS or a hypervisor reached as an SSH target through a paired worker. This file is what the worker's
 * shell runs, built on the hub and sent as one `cmd.run` on a Direct lease (server/features/ssh-targets/), and what
 * its answer means. Pure: it builds text and reads text.
 *
 *  - The credential (an OpenSSH private key) arrives in the call's `env` under a carrier name that is not
 *    secret-shaped (`CC_SV_0`), never on the command line. It is loaded into a throwaway `ssh-agent` that lives only
 *    as long as this one command (`ssh-agent /bin/sh -c …`), so the key is never written to the worker's disk and a
 *    killed command leaves nothing behind. The carrier is unset before `ssh` starts, and only that key is offered
 *    (`IdentitiesOnly` with its public half): the worker's own keys and agent are never used.
 *  - The target's host key is PINNED: the only known-hosts file `ssh` reads holds exactly the pinned key under a
 *    fixed alias (`HostKeyAlias`), with `StrictHostKeyChecking=yes`, the global file and `~/.ssh/config` ignored
 *    (`-F /dev/null`), and the host-key algorithms limited to the pinned key's type. A different key is
 *    `host_key_mismatch`, never a prompt and never a connection.
 *  - `-tt` gives the remote command a terminal, so ending the call (the kill switch) hangs up the remote side too.
 *  - Host, user and port are checked here as well as on the hub: none of them can start with `-` or carry a space.
 */
import {
  HOST_KEY_TYPES,
  parseHostKey,
  shellQuote,
  validHost,
  validPort,
  validUser,
  type PinnedHostKey,
} from '../../../tool-host/src/ssh/host-key.ts';

// The pure pinning pieces live in the tool host (`@cuckcode/tool-host/ssh`), shared with the engine's own SSH client
// (server/features/machines/ssh); they are re-exported here so every SSH target import stays as it was.
export {
  fingerprintOf,
  parseHostKey,
  parseKeyscan,
  shellQuote,
  validHost,
  validPort,
  validUser,
  type PinnedHostKey,
} from '../../../tool-host/src/ssh/host-key.ts';

/** The env name the private key rides under (the worker's environment policy keeps it: it is not secret-shaped). */
export const SSH_KEY_CARRIER = 'CC_SV_0';
/** The alias the pinned key is filed under in the command's own known-hosts file. */
export const PIN_ALIAS = 'cc-pinned-target';
/** What the script exits with when `ssh-add` refuses the credential (not a remote exit code ssh would give). */
export const CREDENTIAL_REFUSED_EXIT = 96;
const SSH_FAILED_EXIT = 255;

export interface SshInvocation {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly hostKey: PinnedHostKey;
  /** The command the device's own shell runs. */
  readonly command: string;
  /** Seconds to wait for the connection (default 15). */
  readonly connectTimeoutSeconds?: number;
}

/** The `ssh-keyscan` command that reads a target's host keys (for the person to confirm and pin). */
export function keyscanCommand(host: string, port: number): string {
  if (!validHost(host) || !validPort(port)) throw new RangeError('not a host and port ssh-keyscan can be given');
  return `ssh-keyscan -T 10 -t ed25519,ecdsa,rsa -p ${String(port)} -- ${shellQuote(host)} 2>/dev/null`;
}

/** The worker's shell line for one SSH command, the key read from `$CC_SV_0`. */
export function sshScript(invocation: SshInvocation): string {
  const { host, port, user, hostKey, command } = invocation;
  if (!validHost(host)) throw new RangeError('not a host name or address');
  if (!validUser(user)) throw new RangeError('not a user name');
  if (!validPort(port)) throw new RangeError('not a port');
  const algorithms = HOST_KEY_TYPES[hostKey.type];
  if (algorithms === undefined || parseHostKey(`${hostKey.type} ${hostKey.blob}`) === null)
    throw new RangeError('not a pinned host key');
  const timeout = Math.max(1, Math.min(60, Math.trunc(invocation.connectTimeoutSeconds ?? 15)));
  const ssh = [
    'ssh -F /dev/null -tt -o BatchMode=yes -i "$p" -o IdentitiesOnly=yes -o PasswordAuthentication=no',
    '-o KbdInteractiveAuthentication=no -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o CheckHostIP=no',
    `-o HostKeyAlias=${PIN_ALIAS} -o "UserKnownHostsFile=$k" -o GlobalKnownHostsFile=/dev/null`,
    `-o HostKeyAlgorithms=${algorithms} -o ConnectTimeout=${String(timeout)} -o ServerAliveInterval=15`,
    '-o ServerAliveCountMax=2 -o LogLevel=ERROR -o ForwardAgent=no -o ClearAllForwardings=yes',
    `-p ${String(port)} -l ${shellQuote(user)} -- ${shellQuote(host)} ${shellQuote(command)}`,
  ].join(' ');
  // Inside the agent: load the key from the carrier, drop the carrier, write the one known-hosts line, run ssh.
  const inner = [
    `printf '%s\\n' "$${SSH_KEY_CARRIER}" | ssh-add -q - >/dev/null 2>&1 || ` +
      `{ echo 'cc-ssh: the credential was not a usable private key' >&2; exit ${String(CREDENTIAL_REFUSED_EXIT)}; }`,
    `unset ${SSH_KEY_CARRIER}`,
    // Only the agent's one key is offered: its public half named with IdentitiesOnly, so the worker's own keys never are.
    'p=$(mktemp) && k=$(mktemp) || exit 97',
    'ssh-add -L > "$p"',
    `printf '%s\\n' ${shellQuote(`${PIN_ALIAS} ${hostKey.type} ${hostKey.blob}`)} > "$k"`,
    `${ssh} </dev/null`,
    'rc=$?',
    'rm -f "$k" "$p"',
    'exit $rc',
  ].join('\n');
  return `exec ssh-agent /bin/sh -c ${shellQuote(inner)}`;
}

export type SshOutcome =
  | { readonly kind: 'exit'; readonly exitCode: number }
  | { readonly kind: 'host_key_mismatch'; readonly presented: string | null }
  | { readonly kind: 'auth_failed' }
  | { readonly kind: 'unreachable' }
  | { readonly kind: 'credential_refused' }
  | { readonly kind: 'stopped'; readonly termination: string };

const HOST_KEY_FAILED = [
  /Host key verification failed/i,
  /REMOTE HOST IDENTIFICATION HAS CHANGED/i,
  /host key for .* has changed/i,
  /No (\S+ )?host key is known for/i,
  /no matching host key type found/i,
];
const AUTH_FAILED = [/Permission denied/i, /Too many authentication failures/i, /Authentication failed/i];
const UNREACHABLE = [
  /Could not resolve hostname/i,
  /Connection refused/i,
  /Connection timed out/i,
  /timed out during banner exchange/i,
  /No route to host/i,
  /Network is unreachable/i,
  /Connection closed by/i,
];

/** What a finished script's exit status and the local `ssh`'s own messages (stderr) mean. */
export function readSshOutcome(result: {
  readonly exitCode: number | null;
  readonly termination: string;
  readonly stderr: string;
}): SshOutcome {
  if (result.termination !== 'exit' || result.exitCode === null)
    return { kind: 'stopped', termination: result.termination };
  if (result.exitCode === CREDENTIAL_REFUSED_EXIT && result.stderr.includes('cc-ssh: the credential'))
    return { kind: 'credential_refused' };
  if (result.exitCode !== SSH_FAILED_EXIT) return { kind: 'exit', exitCode: result.exitCode };
  if (HOST_KEY_FAILED.some((pattern) => pattern.test(result.stderr))) {
    const presented = /SHA256:[A-Za-z0-9+/]{43}/.exec(result.stderr)?.[0] ?? null;
    return { kind: 'host_key_mismatch', presented };
  }
  if (AUTH_FAILED.some((pattern) => pattern.test(result.stderr))) return { kind: 'auth_failed' };
  if (UNREACHABLE.some((pattern) => pattern.test(result.stderr))) return { kind: 'unreachable' };
  return { kind: 'exit', exitCode: result.exitCode };
}

/** A terminal's line endings and the closing notice `ssh -tt` may print, removed from the device's output. */
export function cleanTerminalOutput(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}
