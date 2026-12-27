/**
 * `pnpm check:backend` — the API contract conformance kit: proves a live server speaks the contract the app was built
 * against (docs/api-contract.md), using the app's own HTTP client. Recipe: docs/recipes/verify-your-backend.md.
 *
 *   pnpm check:backend --url http://127.0.0.1:<port> --token <launch token> [--writes]   # an engine (L.10)
 *   pnpm check:backend --mock --writes [--token <t>]   # against the mock backend served over HTTP (CI)
 *
 * The only credential is the engine's launch token (`LOCAL_TOKEN`, its attach file's `token`): there is no sign-in
 * and nothing to refresh (L.13). With --mock the mock server requires its own token (the one given, or a fresh one).
 *
 * Options: --only <group,…> (connect, auth, contract, errors, pagination, streams, uploads, realtime),
 * --area <area,…> (contract areas, the `<area>Api` fragments: `--area auth,orgs` checks a backend that implements
 * only those; ./areas.ts),
 * --fixtures <file.json> (path-parameter values), --timeout <ms>, --json (the report as JSON on stdout),
 * --report <file> (also write the JSON report), --verbose (list passes too), --strict (fail when an endpoint was
 * never exercised). The token can come from CHECK_BACKEND_TOKEN instead of the command line.
 * Exit code: 0 when nothing failed, 1 otherwise, 2 for a usage error.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { startMockServer } from '../mock-server/server.ts';
import { endpointsOfAreas } from './areas.ts';
import { GROUPS, type Group } from './kit.ts';
import { formatReport } from './report.ts';
import { runConformance, type ConformanceReport } from './run.ts';

function usage(message: string): never {
  process.stderr.write(
    `check:backend: ${message}\nUsage: pnpm check:backend --url <base> | --mock  [--token T] [--writes] [--json]\n`,
  );
  process.exit(2);
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      url: { type: 'string' },
      mock: { type: 'boolean', default: false },
      token: { type: 'string' },
      writes: { type: 'boolean', default: false },
      only: { type: 'string' },
      area: { type: 'string' },
      fixtures: { type: 'string' },
      timeout: { type: 'string' },
      json: { type: 'boolean', default: false },
      report: { type: 'string' },
      verbose: { type: 'boolean', default: false },
      strict: { type: 'boolean', default: false },
    },
  });
  if (values.url === undefined && !values.mock) usage('pass --url <base URL> (or --mock)');
  if (values.url !== undefined && values.mock) usage('--url and --mock are exclusive');
  const only = values.only?.split(',').map((name) => name.trim()) as Group[] | undefined;
  for (const name of only ?? []) if (!GROUPS.includes(name)) usage(`unknown group '${name}' (${GROUPS.join(', ')})`);
  let areas: ReturnType<typeof endpointsOfAreas> | undefined;
  try {
    areas = values.area === undefined ? undefined : endpointsOfAreas(values.area.split(',').map((name) => name.trim()));
  } catch (error) {
    usage((error as Error).message);
  }
  const given = values.token ?? process.env['CHECK_BACKEND_TOKEN'];
  if (given === '') usage('--token is empty');
  const fixtures =
    values.fixtures === undefined
      ? undefined
      : (JSON.parse(readFileSync(values.fixtures, 'utf8')) as Record<string, string>);

  // The mock answers like the engine: every request needs its launch token.
  const server = values.mock
    ? await startMockServer({ requireAuth: true, ...(given === undefined ? {} : { token: given }) })
    : undefined;
  let report: ConformanceReport;
  try {
    const baseUrl = server?.url ?? values.url ?? '';
    const token = server?.token ?? given;
    report = await runConformance({
      baseUrl,
      writes: values.writes,
      ...(token === undefined ? {} : { token }),
      ...(fixtures === undefined ? {} : { fixtures }),
      ...(only === undefined ? {} : { only }),
      ...(areas === undefined ? {} : { areas }),
      ...(values.timeout === undefined ? {} : { timeoutMs: Number(values.timeout) }),
    });
  } finally {
    await server?.close();
  }
  if (values.report !== undefined) writeFileSync(values.report, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(
    values.json ? `${JSON.stringify(report, null, 2)}\n` : `${formatReport(report, { verbose: values.verbose })}\n`,
  );
  const unexercised = report.coverage.endpoints - report.coverage.exercised;
  if (values.strict && unexercised > 0) {
    process.stderr.write(`check:backend --strict: ${String(unexercised)} endpoints were never exercised\n`);
    return 1;
  }
  return report.ok ? 0 : 1;
}

if (import.meta.main) process.exitCode = await main();
