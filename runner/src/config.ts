/**
 * The runner's own configuration: a JSON file the machine's operator writes (`CC_RUNNER_CONFIG`), plus the shared
 * secret in a separate file (`CC_RUNNER_SECRET_FILE`, mode 0600). Profiles and images live HERE, never in a request:
 * the hub names a profile (`small`), the runner decides what that means on this machine.
 *
 *   {
 *     "runnerId": "atlas-1", "hubUrl": "wss://hub.example/v1/runner/link",
 *     "socketPath": "/var/run/docker.sock", "projectRoot": "/srv/cc-runner/projects",
 *     "sandboxUid": 1000, "sandboxGid": 1000,
 *     "images": { "base": "alpine@sha256:…" },
 *     "profiles": { "small": { "image": "base", "memoryMiB": 1024, "cpus": 1, "pids": 256, "tmpMiB": 64 } },
 *     "idleStopSeconds": 900, "watchdog": { "fullPercent": 10, "sustainSeconds": 20 },
 *     "egress": { "socketDir": "/run/cc-runner/egress", "relayImage": "base",
 *                 "denyHosts": ["hub.example"], "routes": { "git": { "host": "127.0.0.1", "port": 8080 } } }
 *   }
 *
 * Without `egress` the runner has no egress mode: every sandbox is `NetworkMode none` and a request for egress is
 * refused (./egress/config.ts).
 */
import { readFileSync, statSync } from 'node:fs';
import { parseEgressConfig, type EgressConfig } from './egress/config.ts';
import { RUNNER_ID_PATTERN } from './protocol.ts';
import { anyObject, exactObject, int, str } from './strict.ts';

/** An image the runner may start: pinned by digest, so a tag moving upstream never changes what runs. */
export const IMAGE_REF = /^[a-z0-9][a-z0-9._/-]*(:[A-Za-z0-9._-]+)?@sha256:[0-9a-f]{64}$/;
const KEY = /^[a-z][a-z0-9-]{0,31}$/;

export interface Profile {
  readonly image: string;
  readonly memoryBytes: number;
  /** Whole or fractional cores; null when the engine cannot enforce a CPU cap (rootless Podman on atlas). */
  readonly cpus: number;
  readonly pids: number;
  readonly tmpBytes: number;
}

export interface WatchdogConfig {
  /** Kill when `full` memory pressure (avg10, percent) stays at or above this… */
  readonly fullPercent: number;
  /** …for this long, while `memory.events max` keeps climbing (A0.1: the livelock sat at 16%, never OOM-killed). */
  readonly sustainSeconds: number;
  readonly sampleSeconds: number;
}

export interface RunnerConfig {
  readonly runnerId: string;
  readonly hubUrl: string;
  readonly socketPath: string;
  readonly projectRoot: string;
  readonly sandboxUid: number;
  readonly sandboxGid: number;
  /** Image key → digest-pinned reference. */
  readonly images: Readonly<Record<string, string>>;
  readonly profiles: Readonly<Record<string, Profile>>;
  readonly idleStopSeconds: number;
  /** How often idle sandboxes and finished ones are checked. */
  readonly tickSeconds: number;
  /** An exec's wall-clock cap when the request names none. */
  readonly execTimeoutSeconds: number;
  readonly watchdog: WatchdogConfig;
  /** The egress proxy (A4b.3); null: no sandbox here may have a network. */
  readonly egress: EgressConfig | null;
}

const MIB = 1024 * 1024;

export const DEFAULT_WATCHDOG: WatchdogConfig = { fullPercent: 10, sustainSeconds: 20, sampleSeconds: 2 };

function profile(value: unknown, where: string, images: Readonly<Record<string, string>>): Profile {
  const record = exactObject(value, where, ['image', 'memoryMiB', 'cpus', 'pids', 'tmpMiB']);
  const image = str(record['image'], `${where}.image`, KEY, 32);
  if (images[image] === undefined) throw new Error(`${where}.image: no image '${image}' in images`);
  const cpus = record['cpus'];
  if (typeof cpus !== 'number' || !(cpus > 0) || cpus > 256) throw new Error(`${where}.cpus: expected 0 < cpus ≤ 256`);
  return {
    image,
    memoryBytes: int(record['memoryMiB'], `${where}.memoryMiB`, 16, 1024 * 1024) * MIB,
    cpus,
    pids: int(record['pids'], `${where}.pids`, 16, 65536),
    tmpBytes: int(record['tmpMiB'], `${where}.tmpMiB`, 1, 64 * 1024) * MIB,
  };
}

/** Validates a parsed config object (a test builds one directly). Throws on the first problem. */
export function parseConfig(value: unknown): RunnerConfig {
  const record = exactObject(
    value,
    'config',
    ['runnerId', 'hubUrl', 'socketPath', 'projectRoot', 'sandboxUid', 'sandboxGid', 'images', 'profiles'],
    ['idleStopSeconds', 'tickSeconds', 'execTimeoutSeconds', 'watchdog', 'egress'],
  );
  const imagesIn = anyObject(record['images'], 'images');
  const images: Record<string, string> = {};
  for (const [key, ref] of Object.entries(imagesIn)) {
    images[str(key, 'images key', KEY, 32)] = str(ref, `images.${key}`, IMAGE_REF, 512);
  }
  const profilesIn = anyObject(record['profiles'], 'profiles');
  const profiles: Record<string, Profile> = {};
  for (const [name, entry] of Object.entries(profilesIn)) {
    profiles[str(name, 'profiles key', KEY, 32)] = profile(entry, `profiles.${name}`, images);
  }
  if (Object.keys(profiles).length === 0) throw new Error('profiles: at least one profile');
  const watchdogIn =
    record['watchdog'] === undefined
      ? {}
      : exactObject(record['watchdog'], 'watchdog', [], ['fullPercent', 'sustainSeconds', 'sampleSeconds']);
  const hubUrl = str(record['hubUrl'], 'hubUrl', /^wss?:\/\/[^\s]+$/, 2048);
  return {
    runnerId: str(record['runnerId'], 'runnerId', RUNNER_ID_PATTERN, 40),
    hubUrl,
    socketPath: str(record['socketPath'], 'socketPath', /^\/[^\0]+$/, 1024),
    projectRoot: str(record['projectRoot'], 'projectRoot', /^\/[^\0]+$/, 1024),
    sandboxUid: int(record['sandboxUid'], 'sandboxUid', 1, 2 ** 31 - 1),
    sandboxGid: int(record['sandboxGid'], 'sandboxGid', 1, 2 ** 31 - 1),
    images,
    profiles,
    idleStopSeconds:
      record['idleStopSeconds'] === undefined ? 900 : int(record['idleStopSeconds'], 'idleStopSeconds', 1, 7 * 86400),
    tickSeconds: record['tickSeconds'] === undefined ? 5 : int(record['tickSeconds'], 'tickSeconds', 1, 3600),
    execTimeoutSeconds:
      record['execTimeoutSeconds'] === undefined
        ? 1800
        : int(record['execTimeoutSeconds'], 'execTimeoutSeconds', 1, 6 * 3600),
    watchdog: {
      fullPercent:
        watchdogIn['fullPercent'] === undefined
          ? DEFAULT_WATCHDOG.fullPercent
          : int(watchdogIn['fullPercent'], 'watchdog.fullPercent', 1, 100),
      sustainSeconds:
        watchdogIn['sustainSeconds'] === undefined
          ? DEFAULT_WATCHDOG.sustainSeconds
          : int(watchdogIn['sustainSeconds'], 'watchdog.sustainSeconds', 2, 3600),
      sampleSeconds:
        watchdogIn['sampleSeconds'] === undefined
          ? DEFAULT_WATCHDOG.sampleSeconds
          : int(watchdogIn['sampleSeconds'], 'watchdog.sampleSeconds', 1, 60),
    },
    egress: record['egress'] === undefined ? null : parseEgressConfig(record['egress'], images, hubUrl),
  };
}

/** Reads the shared secret: a file only its owner can read, at least 32 characters. */
export function readSecret(file: string): string {
  const info = statSync(file);
  if ((info.mode & 0o077) !== 0)
    throw new Error(`${file}: the secret file must not be readable by group or others (chmod 600)`);
  const secret = readFileSync(file, 'utf8').trim();
  if (secret.length < 32) throw new Error(`${file}: the secret must be at least 32 characters`);
  return secret;
}

export function loadConfig(file: string): RunnerConfig {
  return parseConfig(JSON.parse(readFileSync(file, 'utf8')) as unknown);
}
