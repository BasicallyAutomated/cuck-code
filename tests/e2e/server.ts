/**
 * Where an e2e run builds, serves and reports. Shared by playwright.config.ts and ./global-setup.ts;
 * DOM-free and NodeNext-safe on purpose (tsconfig.node checks it through playwright.config.ts).
 *
 * Isolation. Parallel git worktrees run e2e on one host, and the Playwright container bind-mounts the
 * same checkout, so nothing here may be shared by accident:
 *  - a LANE (`E2E_LANE`: 'host' by default; 'container' by default from docker/playwright/run.sh, which
 *    honours a caller's E2E_LANE; any other name for e.g. a parallel agent) owns its build directory and
 *    its Playwright output/report folders. Every run empties those (Vite's emptyOutDir, Playwright's
 *    output clearing), so two lanes of one checkout would otherwise delete the assets and artifacts of
 *    each other's runs;
 *  - runs that must never reuse a regular run's build get a lane of their own, derived from the base lane
 *    by suffix (`host` → `host-rebrand`, `host-perf`): a rebrand (`BRAND_FILE`: another brand's build would
 *    replace the default one under a concurrent regular run) and Tier-B perf (`PW_PERF=1`: it runs after
 *    the regular e2e, whose report and artifacts must survive it);
 *  - the preview port is derived from the checkout path and the lane, so two worktrees never meet on
 *    one port — and if a hash collision or a stray server holds it, the run fails loudly because an
 *    existing server is reused only on explicit opt-in (`PW_REUSE_SERVER=1`, ignored in CI), and even
 *    then ./global-setup.ts first checks that it serves this lane's build.
 *
 * Package scripts ask this module, never retype the layout: `node tests/e2e/server.ts outDir` prints the
 * lane's build directory (`pnpm check:bundles` builds and checks exactly what Playwright then serves).
 */
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LANE_NAME = /^[a-z0-9][a-z0-9-]*$/;
// Below Linux's ephemeral range (32768+) so an outgoing connection never holds a preview port.
const PORT_BASE = 20_000;
const PORT_SPAN = 10_000;

export interface E2eServer {
  readonly lane: string;
  /** Checkout root (absolute); the port and every path below derive from it. */
  readonly repoRoot: string;
  /** Vite `--outDir` for the lane's `--mode e2e` build, relative to the repo root. */
  readonly outDir: string;
  readonly host: string;
  readonly port: number;
  readonly baseURL: string;
  /** Playwright `outputDir` (traces, screenshots), relative to the repo root. */
  readonly outputDir: string;
  /** HTML report folder, relative to the repo root. */
  readonly reportDir: string;
  readonly reuseExistingServer: boolean;
}

function derivedPort(repoRoot: string, lane: string): number {
  const digest = createHash('sha256').update(`${repoRoot}\0${lane}`).digest();
  return PORT_BASE + (digest.readUInt32BE(0) % PORT_SPAN);
}

/** `E2E_LANE` (default 'host'), validated: it names directories. Vitest keys its dependency cache on it too. */
export function resolveBaseLane(env: NodeJS.ProcessEnv = process.env): string {
  const base = env['E2E_LANE'] ?? 'host';
  if (!LANE_NAME.test(base)) throw new Error(`E2E_LANE must match ${String(LANE_NAME)}, got '${base}'`);
  return base;
}

/** The lane an e2e run uses: the base lane plus the suffixes of the run kinds that need their own. */
export function resolveE2eLane(env: NodeJS.ProcessEnv = process.env): string {
  const suffixes = [env['BRAND_FILE'] ? 'rebrand' : null, env['PW_PERF'] === '1' ? 'perf' : null];
  return [resolveBaseLane(env), ...suffixes.filter((suffix) => suffix !== null)].join('-');
}

export function resolveE2eServer(env: NodeJS.ProcessEnv = process.env): E2eServer {
  const lane = resolveE2eLane(env);
  const repoRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
  const port = env['E2E_PORT'] ? Number(env['E2E_PORT']) : derivedPort(repoRoot, lane);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error(`E2E_PORT is not a port: ${String(port)}`);
  // 127.0.0.1, not localhost: Node may bind `localhost` to ::1 only while browsers try 127.0.0.1 first.
  const host = '127.0.0.1';
  return {
    lane,
    repoRoot,
    outDir: `dist/e2e-${lane}`,
    host,
    port,
    baseURL: `http://${host}:${String(port)}`,
    outputDir: `test-results/${lane}`,
    reportDir: `playwright-report/${lane}`,
    reuseExistingServer: env['PW_REUSE_SERVER'] === '1' && !env['CI'],
  };
}

/** What `node tests/e2e/server.ts <field>` prints (see the header). */
export const CLI_FIELDS = ['lane', 'outDir', 'baseURL', 'outputDir', 'reportDir'] as const;
export type CliField = (typeof CLI_FIELDS)[number];

export function isCliField(value: string | undefined): value is CliField {
  return CLI_FIELDS.some((field) => field === value);
}

if (import.meta.main) {
  const field = process.argv[2];
  if (!isCliField(field)) {
    process.stderr.write(`usage: node tests/e2e/server.ts <${CLI_FIELDS.join('|')}>\n`);
    process.exit(2);
  }
  process.stdout.write(resolveE2eServer()[field]);
}
