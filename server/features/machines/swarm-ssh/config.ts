/**
 * The swarm's ssh_config (2026-11-25): one `Host` block per machine of the person's, under every name it answers to
 * (its display name, hostname, short hostname, address, id), so `ssh <machine>`, `scp` and `rsync` reach it by name
 * from a command on any other of their machines.
 *
 * Two variants come out of one call, and the set-up on the machine picks (./scripts.ts): `proxy`, when the machine has
 * this app's CLI, dials through `<cli> ssh-proxy` (direct LAN first, else relayed by this app: ./proxy.ts); `direct`
 * names the machine's LAN address. Nothing in either reads the person's own ~/.ssh: the identity is only the key
 * made for this command, the known-hosts file only the pinned keys read from each machine, and `@DIR@` is replaced
 * by the command's own temporary folder when it is written there.
 */

/** One machine the config can reach. */
export interface SwarmHost {
  readonly machineId: string;
  /** Every name it answers to (lower case, no spaces): the first is its Host name. */
  readonly aliases: readonly string[];
  /** Its LAN address (null: none known, so no direct road). */
  readonly address: string | null;
  readonly port: number;
  /** The account the key was authorized for on it (null: not authorized for this command). */
  readonly user: string | null;
  /** Its host keys (`ssh-ed25519 AAAA…` lines), pinned (empty: not read, so it is left out). */
  readonly hostKeys: readonly string[];
}

/** Where the set-up writes things, as written in the config (`@DIR@` is the command's own folder). */
export const DIR = '@DIR@';

/** ProxyCommand for one machine through this app's CLI: direct LAN first, else relayed by the app. */
export interface ProxyRoad {
  /** The CLI's command on the machine (`cuck`). */
  readonly cli: string;
  /** The app's worker gateway, `wss://addr:port`. */
  readonly url: string;
  /** Its certificate's SHA-256 fingerprint (`AB:CD:…`), pinned by the CLI. */
  readonly pin: string;
}

const SAFE_ALIAS = /^[a-z0-9][a-z0-9._-]{0,99}$/;
const SAFE_ADDRESS = /^[0-9a-fA-F:.]{2,45}$/;
const SAFE_USER = /^[a-z_][a-z0-9_.-]{0,31}\$?$/i;
const SAFE_WORD = /^[A-Za-z0-9._:/@=-]{1,300}$/;

/** The names of a host that may go on a `Host` line (no pattern characters, no spaces). */
export const hostAliases = (host: SwarmHost): readonly string[] =>
  host.aliases.filter((alias, index, all) => SAFE_ALIAS.test(alias) && all.indexOf(alias) === index);

/** The one name a host's key is checked under, whatever ssh was given or dialled (its `HostKeyAlias`). */
export const keyAlias = (host: Pick<SwarmHost, 'machineId'>): string =>
  `cuck-${host.machineId.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}`;

const KEY_LINE = /^(ssh-ed25519|ecdsa-sha2-nistp(256|384|521)|ssh-rsa) [A-Za-z0-9+/=]+/;

/** The known-hosts file: each host's pinned keys under its key alias. */
export function knownHosts(hosts: readonly SwarmHost[]): string {
  const lines: string[] = [];
  for (const host of hosts) {
    for (const key of host.hostKeys) {
      const line = KEY_LINE.exec(key.trim())?.[0];
      if (line !== undefined) lines.push(`${keyAlias(host)} ${line}`);
    }
  }
  return lines.length === 0 ? '' : `${lines.join('\n')}\n`;
}

/** The config, `proxy` (through `road` where given) or `direct`. A host with no pinned key is left out of both. */
export function swarmSshConfig(
  hosts: readonly SwarmHost[],
  road: ProxyRoad | null,
): { readonly proxy: string; readonly direct: string } {
  const common = [
    `  IdentityFile ${DIR}/key`,
    '  IdentitiesOnly yes',
    '  IdentityAgent none',
    `  UserKnownHostsFile ${DIR}/known_hosts`,
    '  GlobalKnownHostsFile /dev/null',
    '  StrictHostKeyChecking yes',
    '  BatchMode yes',
    '  ConnectTimeout 10',
    '  ServerAliveInterval 15',
    '  ForwardAgent no',
    '  ForwardX11 no',
  ];
  const block = (host: SwarmHost, viaProxy: boolean): string[] => {
    const names = hostAliases(host);
    if (names.length === 0 || !host.hostKeys.some((key) => KEY_LINE.test(key.trim()))) return [];
    const address = host.address !== null && SAFE_ADDRESS.test(host.address) ? host.address : null;
    if (!viaProxy && address === null) return [];
    const lines = [`Host ${names.join(' ')}`];
    lines.push(`  HostName ${address ?? names[0] ?? host.machineId}`);
    lines.push(`  Port ${String(host.port)}`);
    lines.push(`  HostKeyAlias ${keyAlias(host)}`);
    if (host.user !== null && SAFE_USER.test(host.user)) lines.push(`  User ${host.user}`);
    if (viaProxy && road !== null && SAFE_WORD.test(road.cli) && SAFE_WORD.test(road.url) && SAFE_WORD.test(road.pin)) {
      const direct = address === null ? '' : ` --direct ${address}:${String(host.port)}`;
      lines.push(
        `  ProxyCommand ${road.cli} ssh-proxy --url ${road.url} --pin ${road.pin} --token-file ${DIR}/token${direct} ${host.machineId}`,
      );
    }
    lines.push(...common);
    return [...lines, ''];
  };
  // Every other name stays the person's own ssh's business: nothing here matches it (no `Host *`).
  const header = ['# Made by this app for one command; removed when it ends. Never read from ~/.ssh.', ''];
  return {
    proxy: [...header, ...hosts.flatMap((host) => block(host, road !== null))].join('\n'),
    direct: [...header, ...hosts.flatMap((host) => block(host, false))].join('\n'),
  };
}

/**
 * The machines a command names after `ssh`, `scp`, `rsync`, `sftp` or `git` (as a word, `user@name`, or `name:path`):
 * the ones whose key is authorized for it. A name it does not mention is in the config but not authorized.
 */
export function mentionedHosts(command: string, hosts: readonly SwarmHost[]): readonly SwarmHost[] {
  if (!/\b(ssh|scp|rsync|sftp|git)\b/.test(command)) return [];
  const words = new Set(
    command
      .toLowerCase()
      .split(/[\s'"`;|&()<>]+/)
      .flatMap((word) => {
        const host = word.replace(/^[^@]*@/, '').replace(/:.*$/, '');
        return host === '' ? [] : [host];
      }),
  );
  return hosts.filter((host) => hostAliases(host).some((alias) => words.has(alias)));
}

/** Whether a command uses SSH at all (only then is anything set up for it). */
export const usesSsh = (command: string): boolean => /\b(ssh|scp|rsync|sftp)\b|\bgit\b/.test(command);
