/**
 * The shell the swarm's SSH runs on the machines (POSIX sh; ./service.ts runs them):
 *
 *  - `AUTHORIZE_SCRIPT` on a TARGET: adds the command's public key to the account's authorized_keys, marked with the
 *    command's id and an end time (`expiry-time`, OpenSSH 8.2+, so a key left behind by a crash stops working by
 *    itself), drops any marked line whose end passed, and answers the account, its sshd port and its host keys.
 *  - `REVOKE_SCRIPT` on a target: removes the command's marked line (the lease ended).
 *  - `wrapCommand` on the machine the command runs on: makes a temporary folder (mode 0700) from the bundle (the key,
 *    the config, the known hosts, the proxy token, the wrappers), puts `ssh`, `scp` and `sftp` wrappers first on the
 *    PATH (each `-F` our config; rsync and git find them as `ssh`), runs the command, and removes the folder when it
 *    exits. The person's own ~/.ssh is never read or written on that machine.
 */

/** The comment every line this app adds to an authorized_keys carries: `cuck-swarm:<id>:<end, epoch seconds>`. */
export const markerOf = (id: string, endsAtEpoch: number): string => `cuck-swarm:${id}:${String(endsAtEpoch)}`;

/** `expiry-time` wants UTC `YYYYMMDDHHMM`. */
export function expiryTime(at: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${String(at.getUTCFullYear())}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}`;
}

/** The authorized_keys line for one command's key (`withExpiry`: the target's sshd reads `expiry-time`). */
export function authorizedLine(publicKey: string, id: string, endsAt: Date, withExpiry: boolean): string {
  const [type, blob] = publicKey.trim().split(/\s+/);
  const options = [
    ...(withExpiry ? [`expiry-time="${expiryTime(endsAt)}"`] : []),
    'no-agent-forwarding',
    'no-X11-forwarding',
  ];
  return `${options.join(',')} ${type ?? ''} ${blob ?? ''} ${markerOf(id, Math.floor(endsAt.getTime() / 1000))}`;
}

/**
 * On a target, as its account (or as root through `sudo -n` when `$CC_AS` is `root`): `$CC_PUB` is the public key,
 * `$CC_ID` the command's id, `$CC_END` its end (epoch seconds), `$CC_EXP` its `expiry-time` (empty: the sshd is too
 * old for it), `$CC_SSHD_DIR` where its sshd keeps its config and host keys (tests; default /etc/ssh). Prints `user=`, `uid=`, `port=`, `openssh=` and one `key=` per host key.
 */
export const AUTHORIZE_SCRIPT = String.raw`set -e
if [ "$CC_AS" = root ] && [ "$(id -u)" != 0 ]; then
  exec sudo -n env CC_AS=root CC_PUB="$CC_PUB" CC_ID="$CC_ID" CC_END="$CC_END" CC_EXP="$CC_EXP" sh -c "$CC_SELF"
fi
h=$(cd ~ && pwd)
mkdir -p "$h/.ssh"
chmod 700 "$h/.ssh"
f="$h/.ssh/authorized_keys"
[ -f "$f" ] || : > "$f"
chmod 600 "$f"
now=$(date +%s)
t="$f.cuck.$$"
awk -v now="$now" '{ if (match($0, /cuck-swarm:[^ :]+:[0-9]+$/)) { n = split(substr($0, RSTART, RLENGTH), a, ":"); if (a[n] + 0 < now + 0) next } print }' "$f" > "$t"
cat "$t" > "$f"
rm -f "$t"
o="no-agent-forwarding,no-X11-forwarding"
[ -z "$CC_EXP" ] || o="expiry-time=\"$CC_EXP\",$o"
printf '%s %s cuck-swarm:%s:%s\n' "$o" "$CC_PUB" "$CC_ID" "$CC_END" >> "$f"
printf 'user=%s\nuid=%s\n' "$(id -un)" "$(id -u)"
sd=$CC_SSHD_DIR
[ -n "$sd" ] || sd=/etc/ssh
p=$(awk 'tolower($1) == "port" { print $2; exit }' "$sd/sshd_config" 2>/dev/null || true)
[ -n "$p" ] || p=22
printf 'port=%s\n' "$p"
printf 'openssh=%s\n' "$(ssh -V 2>&1 | sed -n 's/^OpenSSH_\([0-9]*\.[0-9]*\).*/\1/p')"
for k in "$sd/ssh_host_ed25519_key.pub" "$sd/ssh_host_ecdsa_key.pub" "$sd/ssh_host_rsa_key.pub"; do
  [ -r "$k" ] && printf 'key=%s\n' "$(cut -d' ' -f1,2 < "$k")"
done
exit 0`;

/** On a target: removes the line marked with `$CC_ID` (as root through `sudo -n` when `$CC_AS` is `root`). */
export const REVOKE_SCRIPT = String.raw`if [ "$CC_AS" = root ] && [ "$(id -u)" != 0 ]; then
  exec sudo -n env CC_AS=root CC_ID="$CC_ID" sh -c "$CC_SELF"
fi
f="$(cd ~ && pwd)/.ssh/authorized_keys"
[ -f "$f" ] || exit 0
t="$f.cuck.$$"
grep -v -F "cuck-swarm:$CC_ID:" "$f" > "$t" || true
cat "$t" > "$f"
rm -f "$t"
exit 0`;

/** What an authorize answered. */
export interface Authorized {
  readonly user: string;
  readonly root: boolean;
  readonly port: number;
  /** The target's OpenSSH version (`9.9`), or null when it printed none. */
  readonly openssh: string | null;
  readonly hostKeys: readonly string[];
}

export function parseAuthorized(stdout: string): Authorized {
  const values = new Map<string, string[]>();
  for (const line of stdout.split('\n')) {
    const at = line.indexOf('=');
    if (at <= 0) continue;
    const key = line.slice(0, at);
    values.set(key, [...(values.get(key) ?? []), line.slice(at + 1).trim()]);
  }
  const one = (key: string): string | undefined => values.get(key)?.[0];
  const user = one('user');
  if (user === undefined || user === '') throw new Error('the machine did not say which account the key is for');
  const port = Number(one('port') ?? '22');
  const openssh = one('openssh');
  return {
    user,
    root: one('uid') === '0',
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 22,
    openssh: openssh === undefined || openssh === '' ? null : openssh,
    hostKeys: (values.get('key') ?? []).filter((key) => key !== ''),
  };
}

/** Whether an OpenSSH version reads `expiry-time` (8.2 and later). */
export function readsExpiry(version: string | null): boolean {
  if (version === null) return false;
  const [major, minor] = version.split('.').map(Number);
  return (major ?? 0) > 8 || ((major ?? 0) === 8 && (minor ?? 0) >= 2);
}

/** The files the command's folder gets, by name (base64 each, one `name content` line a file). */
export interface SwarmBundle {
  readonly key: string;
  readonly knownHosts: string;
  readonly configProxy: string;
  readonly configDirect: string;
  readonly token: string;
}

/** One `ssh`/`scp`/`sftp` wrapper: our config first, the real tool found on the PATH without our folder. */
const WRAPPER = `#!/bin/sh
p=$(printf '%s' "$PATH" | sed "s#^$CUCK_SWARM_SSH/bin:##")
PATH=$p
export PATH
exec @TOOL@ -F "$CUCK_SWARM_SSH/config" "$@"
`;

export function bundleText(bundle: SwarmBundle): string {
  const line = (name: string, text: string): string => `${name} ${Buffer.from(text).toString('base64')}`;
  return [
    line('key', bundle.key.endsWith('\n') ? bundle.key : `${bundle.key}\n`),
    line('known_hosts', bundle.knownHosts),
    line('config.proxy', bundle.configProxy),
    line('config.direct', bundle.configDirect),
    line('token', bundle.token),
    line('w', WRAPPER),
    '',
  ].join('\n');
}

/**
 * The command, wrapped: the bundle read from stdin (`stdin: true`, the tool road) or from a here-document (a road
 * with no stdin: the bundle then rides the command line), the folder set up, the command run, the folder removed.
 */
export function wrapCommand(command: string, options: { readonly bundle?: string; readonly cli: string }): string {
  const read =
    options.bundle === undefined ? 'cat' : `cat <<'CUCK_SWARM_BUNDLE'\n${options.bundle.trimEnd()}\nCUCK_SWARM_BUNDLE`;
  return `__cuck_dec() { if printf 'YQ==' | base64 -d >/dev/null 2>&1; then base64 -d; else base64 -D; fi; }
__cuck_d=$(umask 077 && mktemp -d "\${TMPDIR:-/tmp}/cuck-ssh.XXXXXX") || exit 97
trap 'rm -rf "$__cuck_d"' EXIT
trap 'exit 130' INT TERM HUP
{ ${read}
} | while IFS=' ' read -r __n __c; do
  case "$__n" in key|known_hosts|config.proxy|config.direct|token|w) (umask 077 && printf '%s' "$__c" | __cuck_dec > "$__cuck_d/$__n") ;; esac
done
mkdir -p "$__cuck_d/bin"
for __t in ssh scp sftp; do sed "s#@TOOL@#$__t#g" "$__cuck_d/w" > "$__cuck_d/bin/$__t"; chmod 700 "$__cuck_d/bin/$__t"; done
__cuck_cli=$(command -v ${options.cli} 2>/dev/null || true)
if [ -n "$__cuck_cli" ] && [ -s "$__cuck_d/config.proxy" ]; then __cuck_c="$__cuck_d/config.proxy"; else __cuck_c="$__cuck_d/config.direct"; fi
sed "s#@DIR@#$__cuck_d#g; s#@CUCK@#$__cuck_cli#g" "$__cuck_c" > "$__cuck_d/config"
CUCK_SWARM_SSH=$__cuck_d
export CUCK_SWARM_SSH
PATH="$__cuck_d/bin:$PATH"
export PATH
unset __n __c __t __cuck_c __cuck_cli
exec </dev/null
${command}`;
}
