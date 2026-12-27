/**
 * check-crate-age — Cargo has no `minimumReleaseAge` (until `[registry] global-min-publish-age` lands in a
 * stable toolchain we use), so this gate gives Rust dependencies the same 7-day quarantine pnpm enforces for
 * npm: fresh publishes are where compromised releases land before they are yanked.
 *
 * Reads src-tauri/Cargo.lock (absent → notice, exit 0) and fails on any crates.io package version younger
 * than 7 days unless scripts/crate-age-allow.json has `"name@version": "reason"` for it.
 *
 * Publish times come from the sparse index (https://index.crates.io/<prefix>/<name>, the `pubtime` of each
 * version line): static CDN files that exist for Cargo clients, one request per crate name and no API rate
 * limit, so a cold CI run over a ~500-crate Tauri lockfile is quick and never throttled. Only a version whose
 * index line lacks `pubtime` falls back to https://crates.io/api/v1/crates/<name>/<version> (`created_at`),
 * under the crates.io data-access policy: at most one API request per second, and a User-Agent with contact
 * information (CRATE_AGE_CONTACT, else package.json `repository`) — without one the lookup fails closed
 * rather than calling the API anonymously.
 *
 * Etiquette for both: an identifying User-Agent, at most 4 requests in flight, retries with backoff on
 * 429/5xx, and an on-disk cache (node_modules/.cache/crate-age.json) — publish dates never change, so each
 * version is fetched once per machine.
 *
 * Usage: node scripts/check-crate-age.ts [--lock <Cargo.lock>] [--min-age-days 7]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { readPackageInfo, REPO_ROOT } from './lib/paths.ts';

export const DEFAULT_LOCK = 'src-tauri/Cargo.lock';
export const ALLOW_FILE = 'scripts/crate-age-allow.json';
export const CACHE_FILE = 'node_modules/.cache/crate-age.json';
export const MIN_AGE_DAYS = 7;
export const INDEX_BASE = 'https://index.crates.io';
export const API_BASE = 'https://crates.io/api/v1/crates';
/** crates.io data-access policy: no more than one API request per second. */
export const API_INTERVAL_MS = 1000;
const CONCURRENCY = 4;
const MAX_RETRIES = 3;
const CRATES_IO_SOURCES = new Set([
  'registry+https://github.com/rust-lang/crates.io-index',
  'sparse+https://index.crates.io/',
]);

export interface LockedCrate {
  readonly name: string;
  readonly version: string;
}

/**
 * Minimal Cargo.lock reader: `[[package]]` tables with `name`, `version`, `source`. Path and git
 * dependencies and other registries are skipped (git sources are banned by cargo-deny instead).
 */
export function parseCargoLock(text: string): LockedCrate[] {
  const crates: LockedCrate[] = [];
  for (const block of text.split(/^\[\[package\]\]\s*$/m).slice(1)) {
    const field = (key: string): string | undefined =>
      new RegExp(`^${key}\\s*=\\s*"([^"]*)"\\s*$`, 'm').exec(block)?.[1];
    const name = field('name');
    const version = field('version');
    const source = field('source');
    if (name === undefined || version === undefined || source === undefined || !CRATES_IO_SOURCES.has(source)) continue;
    crates.push({ name, version });
  }
  const seen = new Set<string>();
  return crates.filter((crate) => {
    const key = `${crate.name}@${crate.version}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Cargo's sparse-index layout: `1/a`, `2/ab`, `3/a/abc`, `ab/cd/abcd…`, always lowercase. */
export function sparseIndexPath(name: string): string {
  const lower = name.toLowerCase();
  if (lower.length <= 2) return `${String(lower.length)}/${lower}`;
  if (lower.length === 3) return `3/${lower.slice(0, 1)}/${lower}`;
  return `${lower.slice(0, 2)}/${lower.slice(2, 4)}/${lower}`;
}

/** version → pubtime for every index line that has one (malformed lines are skipped, never trusted). */
export function parseIndexFile(text: string): Map<string, string> {
  const times = new Map<string, string>();
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof entry !== 'object' || entry === null) continue;
    const { vers, pubtime } = entry as { vers?: unknown; pubtime?: unknown };
    if (typeof vers === 'string' && typeof pubtime === 'string' && !Number.isNaN(Date.parse(pubtime))) {
      times.set(vers, pubtime);
    }
  }
  return times;
}

export interface FetchResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  text(): Promise<string>;
}

export type FetchLike = (url: string, init: { headers: Record<string, string> }) => Promise<FetchResponse>;

export interface CrateAgeOptions {
  readonly crates: readonly LockedCrate[];
  readonly fetch: FetchLike;
  /** Product token for the User-Agent, e.g. `<package>-check-crate-age`. */
  readonly agent: string;
  /** Email or URL for the User-Agent; required before the crates.io API is called. */
  readonly contact: string | undefined;
  /** `name@version` → publish time (ISO). Mutated with new lookups. */
  readonly cache: Record<string, string>;
  readonly allow: Readonly<Record<string, string>>;
  readonly now: Date;
  readonly minAgeDays?: number;
  /** Backoff unit for retries (ms); tests pass 0. */
  readonly retryDelayMs?: number;
  /** Minimum spacing between API request starts (ms); tests pass a small value. */
  readonly apiIntervalMs?: number;
}

export interface CrateAgeResult {
  readonly checked: number;
  /** Versions resolved by this run (not from the cache). */
  readonly fetched: number;
  /** Versions that needed the API because their index line had no `pubtime`. */
  readonly apiLookups: number;
  readonly tooNew: readonly { readonly crate: string; readonly createdAt: string; readonly ageDays: number }[];
  readonly allowed: readonly { readonly crate: string; readonly reason: string }[];
  readonly errors: readonly string[];
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Spaces request starts at least `intervalMs` apart, shared by every worker (requests may still overlap). Each turn
 * waits from when the previous one actually started, not from a slot booked ahead: a turn whose timer fired late (a
 * busy event loop) would otherwise start closer to the next one than the interval.
 */
function pacer(intervalMs: number): () => Promise<void> {
  let previous: Promise<number> = Promise.resolve(Number.NEGATIVE_INFINITY);
  return () => {
    const started = previous.then(async (last) => {
      const wait = last + intervalMs - Date.now();
      if (wait > 0) await sleep(wait);
      return Date.now();
    });
    previous = started;
    return started.then(() => undefined);
  };
}

const userAgent = (options: CrateAgeOptions): string =>
  options.contact === undefined ? options.agent : `${options.agent} (${options.contact})`;

/** GET with retries on 429/5xx (honouring Retry-After); `null` for 404, which callers turn into an error. */
async function getText(
  url: string,
  what: string,
  options: CrateAgeOptions,
  beforeEach: () => Promise<void>,
): Promise<string | null> {
  const delay = options.retryDelayMs ?? 1000;
  for (let attempt = 0; ; attempt++) {
    await beforeEach();
    const response = await options.fetch(url, {
      headers: { 'User-Agent': userAgent(options), Accept: 'application/json' },
    });
    if (response.ok) return response.text();
    if (response.status === 404) return null;
    const retryable = response.status === 429 || response.status >= 500;
    if (!retryable || attempt >= MAX_RETRIES) throw new Error(`${what}: HTTP ${String(response.status)}`);
    const retryAfter = Number(response.headers.get('retry-after'));
    await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : delay * 2 ** attempt);
  }
}

async function apiCreatedAt(crate: LockedCrate, options: CrateAgeOptions, pace: () => Promise<void>): Promise<string> {
  const key = `${crate.name}@${crate.version}`;
  if (options.contact === undefined) {
    throw new Error(
      `${key}: the index has no pubtime and the crates.io API needs contact information in the User-Agent — ` +
        'set CRATE_AGE_CONTACT (an email or URL) or package.json "repository"',
    );
  }
  const url = `${API_BASE}/${encodeURIComponent(crate.name)}/${encodeURIComponent(crate.version)}`;
  const text = await getText(url, `crates.io API for ${key}`, options, pace);
  if (text === null) throw new Error(`crates.io API for ${key}: HTTP 404`);
  const body = JSON.parse(text) as { version?: { created_at?: unknown } };
  const createdAt = body.version?.created_at;
  if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) {
    throw new Error(`crates.io API for ${key}: no created_at`);
  }
  return createdAt;
}

export async function checkCrateAges(options: CrateAgeOptions): Promise<CrateAgeResult> {
  const minAgeMs = (options.minAgeDays ?? MIN_AGE_DAYS) * 24 * 60 * 60 * 1000;
  const errors: string[] = [];
  const paceApi = pacer(options.apiIntervalMs ?? API_INTERVAL_MS);
  const unpaced = (): Promise<void> => Promise.resolve();

  // One index file per crate name covers every locked version of it.
  const pending = new Map<string, LockedCrate[]>();
  for (const crate of options.crates) {
    if (options.cache[`${crate.name}@${crate.version}`] !== undefined) continue;
    pending.set(crate.name, [...(pending.get(crate.name) ?? []), crate]);
  }
  const queue = [...pending.values()];
  let fetched = 0;
  let apiLookups = 0;

  const resolveName = async (versions: readonly LockedCrate[]): Promise<void> => {
    const name = versions[0]?.name ?? '';
    const text = await getText(`${INDEX_BASE}/${sparseIndexPath(name)}`, `index for ${name}`, options, unpaced);
    if (text === null) throw new Error(`index for ${name}: not found on crates.io`);
    const times = parseIndexFile(text);
    for (const crate of versions) {
      const key = `${crate.name}@${crate.version}`;
      try {
        let time = times.get(crate.version);
        if (time === undefined) {
          apiLookups++;
          time = await apiCreatedAt(crate, options, paceApi);
        }
        options.cache[key] = time;
        fetched++;
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
      }
    }
  };

  const worker = async (): Promise<void> => {
    for (let versions = queue.shift(); versions !== undefined; versions = queue.shift()) {
      try {
        await resolveName(versions);
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));

  const tooNew: { crate: string; createdAt: string; ageDays: number }[] = [];
  const allowed: { crate: string; reason: string }[] = [];
  for (const crate of options.crates) {
    const key = `${crate.name}@${crate.version}`;
    const createdAt = options.cache[key];
    if (createdAt === undefined) continue;
    const ageMs = options.now.getTime() - Date.parse(createdAt);
    if (ageMs >= minAgeMs) continue;
    const reason = options.allow[key];
    if (reason !== undefined) allowed.push({ crate: key, reason });
    else tooNew.push({ crate: key, createdAt, ageDays: Math.max(0, ageMs) / 86_400_000 });
  }
  return { checked: options.crates.length, fetched, apiLookups, tooNew, allowed, errors: errors.sort() };
}

function readJsonRecord(file: string): Record<string, string> {
  if (!existsSync(file)) return {};
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error(`${file} must be a JSON object`);
  // `$`-prefixed keys are documentation (e.g. "$comment"), not entries.
  return Object.fromEntries(
    Object.entries(raw).filter(
      (entry): entry is [string, string] => !entry[0].startsWith('$') && typeof entry[1] === 'string',
    ),
  );
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { lock: { type: 'string' }, 'min-age-days': { type: 'string' } },
    strict: true,
  });
  const lockPath = path.resolve(REPO_ROOT, values.lock ?? DEFAULT_LOCK);
  if (!existsSync(lockPath)) {
    console.log(
      `check-crate-age: ${path.relative(REPO_ROOT, lockPath)} not found — no Rust dependencies to check yet.`,
    );
    return;
  }
  const minAgeDays = values['min-age-days'] === undefined ? MIN_AGE_DAYS : Number(values['min-age-days']);
  const pkg = readPackageInfo();
  const envContact = process.env['CRATE_AGE_CONTACT'];
  const contact = envContact !== undefined && envContact !== '' ? envContact : pkg.repositoryUrl;
  const cachePath = path.join(REPO_ROOT, CACHE_FILE);
  const cache = readJsonRecord(cachePath);
  const crates = parseCargoLock(readFileSync(lockPath, 'utf8'));

  const result = await checkCrateAges({
    crates,
    fetch: (url, init) => fetch(url, init),
    agent: `${pkg.name}-check-crate-age`,
    contact,
    cache,
    allow: readJsonRecord(path.join(REPO_ROOT, ALLOW_FILE)),
    now: new Date(),
    minAgeDays,
  });

  mkdirSync(path.dirname(cachePath), { recursive: true });
  writeFileSync(cachePath, `${JSON.stringify(cache, null, 2)}\n`);

  for (const entry of result.allowed) console.log(`  allowed ${entry.crate}: ${entry.reason}`);
  if (result.errors.length > 0) {
    console.error(
      `check-crate-age: ${String(result.errors.length)} lookup(s) failed (the gate cannot pass unverified):`,
    );
    for (const error of result.errors) console.error(`  - ${error}`);
  }
  if (result.tooNew.length > 0) {
    console.error(
      `check-crate-age: ${String(result.tooNew.length)} crate version(s) younger than ${String(minAgeDays)} days:`,
    );
    for (const entry of result.tooNew)
      console.error(`  - ${entry.crate} published ${entry.createdAt} (${entry.ageDays.toFixed(1)} days ago)`);
    console.error(
      `Pin an older version (cargo update -p <name> --precise <version>) or add a reasoned entry to ${ALLOW_FILE}.`,
    );
  }
  if (result.errors.length > 0 || result.tooNew.length > 0) process.exit(1);
  console.log(
    `check-crate-age: ${String(result.checked)} crates.io versions are all ≥ ${String(minAgeDays)} days old ` +
      `(${String(result.fetched)} fetched, ${String(result.apiLookups)} via the API).`,
  );
}

if (import.meta.main) await main();
