/**
 * verify-release-defaults (L.15, strip step 9): what a release does with nothing configured is local only
 * (2026-11-17).
 *
 *  - The desktop build carries and talks to its own engine: `CAPABILITIES.code.localMode` on, written into
 *    src-tauri/brand.gen.json (`pnpm brand:sync`), which is what docker/lib/engine.sh `engine_wanted` reads to stage the
 *    engine into the bundle, and a Tauri production build resolves the http backend (`resolveApiMode`, the rule
 *    vite.config.ts applies) against it.
 *  - A plain `cuck` runs local: the CLI's `server` setting defaults to `local` (the app folder's one engine).
 *  - The engine's own defaults are local: it listens on loopback, its commands run in the sandbox by default, and
 *    direct control of the machine stays available (`LOCAL_SANDBOX=off`; 2026-11-17, Q3).
 *  - The LAN page is off until the person turns it on; turning it on with no password is allowed, with the
 *    `no-password` warning that strongly recommends one (owner 22:45, Q11: a warning, not a block).
 *
 * `releaseDefaultFacts` reads the real tree; `releaseDefaultProblems(facts)` judges any facts, so the test can hand
 * it mutants (scripts/verify-release-defaults.test.ts). `node scripts/verify-release-defaults.ts` prints the problems
 * and exits 1 when there are any.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { API_MODE, resolveApiMode, type ApiMode } from '../config/app.config.ts';
import { CAPABILITIES } from '../config/capabilities.ts';
import { DEFAULT_SETTINGS } from '../packages/cli/src/config.ts';
import { CONFIG_SCHEMA } from '../server/core/config.ts';
import { LAN_OFF, type LanState } from '../server/core/lan/state.ts';
import { sandboxChoice, type SandboxChoice } from '../server/features/sessions/local-sandbox.ts';
import { LOCAL_MODE } from './lib/brand-outputs.ts';

const REPO = join(import.meta.dirname, '..');

export interface ReleaseDefaultFacts {
  /** `CAPABILITIES.code` as the release ships it. */
  readonly code: { readonly enabled: boolean; readonly localMode: boolean };
  /** The committed src-tauri/brand.gen.json `localMode` (what the desktop commands and the builders read). */
  readonly brandGenLocalMode: boolean | null;
  /** What `pnpm brand:sync` would write there now (stale when it differs from the committed file). */
  readonly brandGenWanted: boolean;
  /** Whether docker/lib/engine.sh `engine_wanted` stages the engine into a release (ENGINE_BUNDLE unset). */
  readonly bundlesEngine: boolean;
  /** The backend a Tauri production build resolves (vite.config.ts's rule, no override). */
  readonly desktopApiMode: ApiMode;
  /** The CLI's default `server` setting. */
  readonly cliServer: string | null;
  /** The engine's configuration defaults. */
  readonly engine: { readonly host: string; readonly sandbox: 'on' | 'off' };
  /** What `LOCAL_SANDBOX=off` gives: direct control of the machine. */
  readonly directChoice: SandboxChoice;
  /** The LAN page's state with nothing saved. */
  readonly lan: LanState;
}

/** Whether the builders' own check (docker/lib/engine.sh) would bundle the engine, run as they run it. */
function engineWanted(): boolean {
  try {
    execFileSync('bash', ['-c', 'source docker/lib/engine.sh && engine_wanted'], {
      cwd: REPO,
      env: { ...process.env, ENGINE_BUNDLE: '' },
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}

function committedBrandGen(): boolean | null {
  try {
    const raw: unknown = JSON.parse(readFileSync(join(REPO, 'src-tauri', 'brand.gen.json'), 'utf8'));
    const value = (raw as { localMode?: unknown }).localMode;
    return typeof value === 'boolean' ? value : null;
  } catch {
    return null;
  }
}

export async function releaseDefaultFacts(): Promise<ReleaseDefaultFacts> {
  const code = CAPABILITIES.code;
  const engine = CONFIG_SCHEMA.pick({ HOST: true, LOCAL_SANDBOX: true }).parse({});
  return {
    code: { enabled: code.enabled, localMode: code.localMode },
    brandGenLocalMode: committedBrandGen(),
    brandGenWanted: LOCAL_MODE,
    bundlesEngine: engineWanted(),
    desktopApiMode: resolveApiMode(API_MODE, {
      devSurfaces: false,
      localEngine: code.enabled && code.localMode,
    }),
    cliServer: DEFAULT_SETTINGS.server,
    engine: { host: engine.HOST, sandbox: engine.LOCAL_SANDBOX },
    directChoice: await sandboxChoice('off'),
    lan: LAN_OFF,
  };
}

const LOOPBACK = ['127.0.0.1', '::1', 'localhost'];

/** Every way `facts` is not a local-only release; empty when it is. */
export function releaseDefaultProblems(facts: ReleaseDefaultFacts): string[] {
  const problems: string[] = [];
  if (!facts.code.enabled || !facts.code.localMode) problems.push('CAPABILITIES.code.localMode is not on');
  if (facts.brandGenLocalMode !== facts.brandGenWanted)
    problems.push('src-tauri/brand.gen.json is stale: run pnpm brand:sync');
  if (facts.brandGenLocalMode !== true) problems.push('src-tauri/brand.gen.json does not turn local mode on');
  if (!facts.bundlesEngine) problems.push('a release build would not bundle the engine (docker/lib/engine.sh)');
  if (facts.desktopApiMode !== 'http') problems.push('the desktop build does not talk to its own engine');
  if (facts.cliServer !== 'local') problems.push('a plain cuck does not run local (the server setting default)');
  if (!LOOPBACK.includes(facts.engine.host)) problems.push(`the engine listens on ${facts.engine.host}, not loopback`);
  if (facts.engine.sandbox !== 'on') problems.push('sandboxed commands are not on by default');
  if (facts.directChoice.kind !== 'direct') problems.push('direct control (LOCAL_SANDBOX=off) is not available');
  if (facts.lan.enabled) problems.push('the LAN page is on with nothing saved');
  return problems;
}

if (import.meta.main) {
  const problems = releaseDefaultProblems(await releaseDefaultFacts());
  for (const problem of problems) process.stderr.write(`release defaults: ${problem}\n`);
  if (problems.length === 0) process.stdout.write('release defaults: local only\n');
  process.exit(problems.length === 0 ? 0 : 1);
}
