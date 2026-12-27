/**
 * A git URL as an import source (A2d.1). The clone runs on the hub's host, beside the runner, WITH network: never
 * inside a sandbox, whose network is `none`, and never on a person's say-so alone. A URL someone typed is
 * attacker-controlled, so it passes the same refusals as every other URL the server fetches (core/net/safe-fetch):
 *
 *  - https only, no user name or password in it, no internal-looking host name;
 *  - every address the name resolves to must be public (no RFC 1918, loopback, link-local such as the cloud metadata
 *    address 169.254.169.254, carrier-grade NAT, …);
 *  - not the server itself: its PUBLIC_URL host, and any address of this machine's own interfaces;
 *  - git is then PINNED to the address that was checked (`http.curloptResolve`), so a name that answers a public
 *    address to the check and a private one to git (DNS rebinding) cannot be used; redirects are off; only the https
 *    transport is allowed (no ssh, file, ext or git protocol, also for submodules, which are not fetched); hooks and
 *    system or global git config are off; it never prompts for a password.
 *
 * The clone is FULL (no depth): an imported repository keeps its whole history. The cloner itself is a port, so a
 * remote runner can clone instead (A3, the worker path) and the verify script can stand in a local origin while the
 * refusals above stay the real ones.
 */
import { execFile } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import { promisify } from 'node:util';
import { isPublicAddress } from '../../core/net/addresses.ts';
import { checkPublicUrl, SafeFetchError, type Resolve, type ResolvedAddress } from '../../core/net/safe-fetch.ts';
import { lookup } from 'node:dns';
import { ImportRefusal } from './refusal.ts';

const run = promisify(execFile);

export const systemResolve: Resolve = (hostname) =>
  new Promise((resolve, reject) => {
    lookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
      if (error !== null) reject(error);
      else resolve(addresses.map((entry) => ({ address: entry.address, family: entry.family === 6 ? 6 : 4 })));
    });
  });

/** This machine's own addresses (every interface), which a clone may never be pointed at. */
export function ownAddresses(): ReadonlySet<string> {
  const set = new Set<string>();
  for (const list of Object.values(networkInterfaces())) {
    for (const entry of list ?? []) set.add(entry.address.toLowerCase().split('%')[0] ?? entry.address);
  }
  return set;
}

export interface GitUrlRules {
  readonly resolve: Resolve;
  /** Host names that are this server (its PUBLIC_URL's). */
  readonly selfHosts: readonly string[];
  /** Addresses that are this server (its interfaces). */
  readonly selfAddresses: ReadonlySet<string>;
}

/** A checked clone target: the URL and the one address git is pinned to. */
export interface CheckedGitUrl {
  readonly url: URL;
  readonly address: ResolvedAddress;
}

const refused = (message: string) => new ImportRefusal('source_refused', message);

/** Applies every refusal above, touching only DNS. Throws `source_refused` with a message for the person. */
export async function checkGitUrl(value: string, rules: GitUrlRules): Promise<CheckedGitUrl> {
  let url: URL;
  try {
    url = checkPublicUrl(value.trim());
  } catch (error) {
    if (error instanceof SafeFetchError) throw refused(`That git URL is refused: ${error.message}`);
    throw error;
  }
  const host = (url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname).toLowerCase();
  if (rules.selfHosts.some((self) => self.toLowerCase() === host)) {
    throw refused('That git URL points at this server itself.');
  }
  let addresses: readonly ResolvedAddress[];
  try {
    addresses = await rules.resolve(host);
  } catch {
    throw new ImportRefusal('source_unavailable', `The host ${host} could not be found.`);
  }
  if (addresses.length === 0) throw new ImportRefusal('source_unavailable', `The host ${host} could not be found.`);
  for (const entry of addresses) {
    if (!isPublicAddress(entry.address)) throw refused('That git URL points at a private or reserved address.');
    if (rules.selfAddresses.has(entry.address.toLowerCase()))
      throw refused('That git URL points at this server itself.');
  }
  const address = addresses[0];
  if (address === undefined) throw new ImportRefusal('source_unavailable', `The host ${host} could not be found.`);
  return { url, address };
}

/** Clones a checked URL into `destination` (a folder that does not exist yet). */
export type GitCloner = (target: CheckedGitUrl, destination: string, signal: AbortSignal) => Promise<void>;

/** The hub host's cloner: the system git, pinned to the checked address, every other door shut. */
export const hostGitCloner: GitCloner = async (target, destination, signal) => {
  const port = target.url.port === '' ? '443' : target.url.port;
  const pinned = target.address.family === 6 ? `[${target.address.address}]` : target.address.address;
  try {
    await run(
      'git',
      [
        '-c',
        'protocol.allow=never',
        '-c',
        'protocol.https.allow=always',
        '-c',
        'http.followRedirects=false',
        '-c',
        `http.curloptResolve=${target.url.hostname}:${port}:${pinned}`,
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'core.symlinks=false',
        '-c',
        'credential.helper=',
        'clone',
        '--no-recurse-submodules',
        '--template=',
        '--',
        target.url.href,
        destination,
      ],
      {
        signal,
        timeout: 15 * 60_000,
        maxBuffer: 1024 * 1024,
        env: {
          PATH: process.env['PATH'] ?? '/usr/bin:/bin',
          HOME: destination,
          GIT_TERMINAL_PROMPT: '0',
          GIT_ASKPASS: 'true',
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_LFS_SKIP_SMUDGE: '1',
        },
      },
    );
  } catch (error) {
    signal.throwIfAborted();
    const detail = (error as { stderr?: string }).stderr ?? '';
    const reason = /could not read Username|Authentication failed|403|401/i.test(detail)
      ? 'the repository needs a sign-in (private repositories are not supported yet)'
      : 'git could not clone it';
    throw new ImportRefusal('source_unavailable', `The repository could not be cloned: ${reason}.`);
  }
};
