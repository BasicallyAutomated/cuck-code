/**
 * A push to an OUTSIDE remote (A2b.10; DESIGN § Git as a service: push goes through `CuckGitService` like every git
 * write). Optional and explicit, never a default:
 *
 *  - the remote is an explicit URL, named in the call, and one the project allows (`policy.allowed`, set by a person).
 *    There is no default remote, no `origin`, and no hosting service assumed (never GitHub by default);
 *  - https only, no user name or password in the URL; a host that is private infrastructure (RFC 1918, loopback,
 *    link-local, carrier-grade NAT, an internal name, or one that RESOLVES to any of those) is refused, and git is
 *    pinned to the address that was checked, so a name cannot answer differently to git (DNS rebinding);
 *  - the credential is a project secret BY NAME (server/features/project-secrets). Its value goes to git through
 *    the process environment only, read by a credential helper that names the variables; never in argv, the URL,
 *    a file or the config. Everything git prints is scrubbed of it (and its URL and base64 forms) before it is
 *    returned or logged, so the transcript and the logs only ever say `[secret:NAME]`;
 *  - only a lane's own branch: a protected branch (`main`) is never pushed from here. Hooks are off.
 */
import { lookup } from 'node:dns';
import { isIP } from 'node:net';
import { isPublicAddress } from '../../core/net/addresses.ts';
import { checkPublicUrl, SafeFetchError, type Resolve, type ResolvedAddress } from '../../core/net/safe-fetch.ts';
import { SecretRegistry, secretMarker, type Secret } from '../../core/secrets/index.ts';
import type { MergeOps } from './merge.ts';

export type PushRefusalCode =
  | 'no_remote'
  | 'no_credential'
  | 'invalid_remote'
  | 'unknown_remote'
  | 'private_remote'
  | 'unknown_credential'
  | 'protected_branch'
  | 'invalid_branch'
  | 'push_failed';

export class PushRefusal extends Error {
  readonly code: PushRefusalCode;
  /** git's output, already scrubbed of the credential. */
  readonly output: string;
  constructor(code: PushRefusalCode, message: string, output = '') {
    super(message);
    this.name = 'PushRefusal';
    this.code = code;
    this.output = output;
  }
}

export interface PushRemotePolicy {
  /** The outside remotes this project may push to (exact URLs a person registered); nothing else is pushed to. */
  readonly allowed: readonly string[];
  readonly resolve?: Resolve;
  /** `http:` and private addresses: local development and tests only. */
  readonly allowHttp?: boolean;
  readonly allowPrivate?: boolean;
}

export interface PushRequest {
  readonly branch: string;
  /** The remote's URL, explicitly. */
  readonly remote: string | null;
  /** A project secret by name (its value never travels with the request), and the user name to send it with. */
  readonly credential: { readonly secret: string; readonly username?: string } | null;
}

export interface PushDeps {
  readonly policy: PushRemotePolicy;
  /** The named project secret at the moment of the push (`project-secrets` `deliver`), or null. */
  readonly secret: (name: string) => Promise<Secret | null>;
  /** A log line (already scrubbed): what was pushed where, never the credential. */
  readonly log?: (line: string) => void;
}

export interface PushResult {
  readonly branch: string;
  readonly remote: string;
  readonly head: string;
  /** git's output, scrubbed of the credential. */
  readonly output: string;
}

/** What signs in to a remote: a project secret and the user name sent with it. */
export interface RemoteCredential {
  readonly name: string;
  readonly user: string;
  readonly secret: Secret;
}

/**
 * How git talks to a checked remote, whichever way it goes (a push here, a fetch in ../online-repos): the leading
 * `-c` settings (this protocol only, no redirect, no hook, pinned to the checked address, the credential from the
 * environment and from nowhere else), the environment that carries the credential, and the scrubber for what it prints.
 */
export function remoteCall(
  { url, pin }: { readonly url: URL; readonly pin: ResolvedAddress | null },
  credential: RemoteCredential | null,
): {
  readonly remote: string;
  readonly config: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly registry: SecretRegistry;
} {
  const registry = new SecretRegistry();
  const value = credential?.secret.reveal() ?? '';
  if (credential !== null) {
    const marker = secretMarker(credential.name);
    registry.add(value, marker);
    registry.add(Buffer.from(`${credential.user}:${value}`).toString('base64'), marker);
  }
  const port = url.port === '' ? (url.protocol === 'http:' ? '80' : '443') : url.port;
  const address = pin === null ? null : pin.family === 6 ? `[${pin.address}]` : pin.address;
  const config = [
    'protocol.allow=never',
    `protocol.${url.protocol.slice(0, -1)}.allow=always`,
    'http.followRedirects=false',
    'core.hooksPath=/dev/null',
    'credential.helper=',
    ...(credential === null ? [] : [`credential.helper=${HELPER}`]),
    'credential.interactive=false',
    ...(address === null ? [] : [`http.curloptResolve=${url.hostname}:${port}:${address}`]),
  ].flatMap((entry) => ['-c', entry]);
  return {
    remote: normalize(url),
    config,
    env: credential === null ? {} : { CC_PUSH_USER: credential.user, CC_PUSH_SECRET: value },
    registry,
  };
}

export type PushOps = Pick<MergeOps, 'repoRoot' | 'isProtected' | 'run' | 'resolve'>;

// A credential helper that reads the two variables from its environment, answering `get` only.
const HELPER = `!f() { test "$1" = get || exit 0; printf 'username=%s\\npassword=%s\\n' "$CC_PUSH_USER" "$CC_PUSH_SECRET"; }; f`;

const dnsResolve: Resolve = (hostname) =>
  new Promise((resolve, reject) => {
    lookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
      if (error) reject(error);
      else resolve(addresses.map((entry) => ({ address: entry.address, family: entry.family === 6 ? 6 : 4 })));
    });
  });

const normalize = (url: URL): string => url.href.replace(/\/+$/, '');

/** The remote, checked: allowed, not private infrastructure, and the address git is pinned to (null: an IP). */
export async function checkRemote(
  value: string,
  policy: PushRemotePolicy,
): Promise<{ url: URL; pin: ResolvedAddress | null }> {
  let url: URL;
  try {
    url = checkPublicUrl(value.trim(), {
      allowHttp: policy.allowHttp === true,
      allowPrivate: policy.allowPrivate === true,
    });
  } catch (error) {
    if (!(error instanceof SafeFetchError)) throw error;
    throw new PushRefusal(error.code === 'blocked' ? 'private_remote' : 'invalid_remote', error.message);
  }
  const allowed = policy.allowed.flatMap((entry) => (URL.canParse(entry) ? [normalize(new URL(entry))] : []));
  if (!allowed.includes(normalize(url))) {
    throw new PushRefusal('unknown_remote', 'That remote is not one this project may push to; a person adds it first.');
  }
  const host = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname;
  if (isIP(host) !== 0) return { url, pin: null };
  let addresses: readonly ResolvedAddress[];
  try {
    addresses = await (policy.resolve ?? dnsResolve)(host);
  } catch {
    throw new PushRefusal('invalid_remote', `The host ${host} could not be found.`);
  }
  if (addresses.length === 0) throw new PushRefusal('invalid_remote', `The host ${host} could not be found.`);
  if (policy.allowPrivate !== true && addresses.some((entry) => !isPublicAddress(entry.address))) {
    throw new PushRefusal('private_remote', 'That remote resolves to a private or reserved address.');
  }
  return { url, pin: addresses[0] ?? null };
}

/** One push: the checks, the credential through the environment, and git's output scrubbed of it. */
export class BranchPush {
  readonly ops: PushOps;

  constructor(ops: PushOps) {
    this.ops = ops;
  }

  /** git's output with every form of the credential replaced by its marker (a mutant leaves it). */
  protected scrub(text: string, registry: SecretRegistry, value: string, marker: string): string {
    return registry.scrub(value === '' ? text : text.split(value).join(marker));
  }

  /** Pushes `request.branch` to the explicit remote with the named credential, or refuses and pushes nothing. */
  async run(request: PushRequest, deps: PushDeps): Promise<PushResult> {
    const ops = this.ops;
    if (ops.isProtected(request.branch)) {
      throw new PushRefusal('protected_branch', `${request.branch} is never pushed from here; push a task branch.`);
    }
    if (request.remote === null || request.remote.trim() === '') {
      throw new PushRefusal('no_remote', 'A push names its remote explicitly; there is no default remote.');
    }
    if (request.credential === null || request.credential.secret.trim() === '') {
      throw new PushRefusal('no_credential', 'A push names the project secret that holds its credential.');
    }
    const checked = await checkRemote(request.remote, deps.policy);
    const head = await ops.resolve(`refs/heads/${request.branch}`);
    if (head === null) throw new PushRefusal('invalid_branch', `no such branch: ${request.branch}`);
    const name = request.credential.secret;
    const secret = await deps.secret(name);
    if (secret === null) throw new PushRefusal('unknown_credential', `No project secret named ${name}.`);
    const user = request.credential.username ?? 'git';
    const value = secret.reveal();
    const marker = secretMarker(name);
    const { remote, config, env, registry } = remoteCall(checked, { name, user, secret });
    const run = await ops.run(
      ops.repoRoot,
      [...config, 'push', '--porcelain', '--no-verify', remote, `${head}:refs/heads/${request.branch}`],
      { env },
    );
    const output = this.scrub(`${run.stdout}${run.stderr}`.trim(), registry, value, marker);
    const verdict = run.code === 0 ? 'pushed' : 'refused';
    deps.log?.(`push ${request.branch} → ${remote} with ${marker}: ${verdict}\n${output}`);
    if (run.code !== 0) throw new PushRefusal('push_failed', `The push to ${remote} failed.`, output);
    return { branch: request.branch, remote, head, output };
  }
}
