/**
 * `node server/features/code/check-backend.ts [-- <check:backend options>]`: the conformance kit against the REAL
 * code module over a REAL sandbox (A1.13's proof): the stack of ./real-stack.ts (SQLite, the local engine), then
 * `pnpm check:backend --area code --writes` with the stack's launch token, as the one person.
 *
 * Failures are sorted like `pnpm server:check-backend`: on an endpoint this server registers, a real failure (exit
 * 1); on one it does not (the agent endpoints, A2), expected. `CODE_SANDBOX_PROFILE=<anything but code>` is the
 * negative control: the runner has no such profile, so every sandboxed endpoint must fail. Nothing keeps running.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startCodeStack } from './real-stack.ts';

const ROOT = new URL('../../../', import.meta.url);

interface KitReport {
  readonly summary: { readonly pass: number; readonly fail: number; readonly skip: number };
  readonly results: readonly {
    readonly name: string;
    readonly status: string;
    readonly endpoint?: string;
    readonly detail?: string;
  }[];
}

const reportDir = mkdtempSync(join(tmpdir(), 'code-check-report-'));
const reportFile = join(reportDir, 'report.json');
const stack = await startCodeStack({
  ...(process.env['CODE_SANDBOX_PROFILE'] ? { profile: process.env['CODE_SANDBOX_PROFILE'] } : {}),
});
let exitCode: number;
try {
  const kit = await new Promise<number>((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        'scripts/check-backend/cli.ts',
        '--url',
        stack.url,
        '--token',
        stack.token,
        '--writes',
        '--area',
        'code',
        '--report',
        reportFile,
        ...process.argv.slice(2),
      ],
      { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'] },
    );
    child.on('error', reject);
    child.on('exit', (code) => {
      resolve(code ?? 1);
    });
  });
  const report = JSON.parse(readFileSync(reportFile, 'utf8')) as KitReport;
  const registered = new Set<string>(stack.server.built.endpoints);
  const failures = report.results.filter((result) => result.status === 'fail');
  const expected = failures.filter((result) => result.endpoint !== undefined && !registered.has(result.endpoint));
  const real = failures.filter((result) => !expected.includes(result));
  const out = [
    '',
    `code check-backend (real server, real sandbox): ${String(report.summary.pass)} passed, ${String(real.length)} ` +
      `failed, ${String(expected.length)} expected (endpoints this server does not implement), ` +
      `${String(report.summary.skip)} skipped`,
  ];
  for (const result of expected) out.push(`  expected: ${result.endpoint ?? ''} — ${result.name}`);
  for (const result of real) out.push(`  FAILED:   ${result.endpoint ?? ''} — ${result.name}: ${result.detail ?? ''}`);
  process.stdout.write(`${out.join('\n')}\n`);
  exitCode = real.length === 0 && (kit === 0 || failures.length > 0) ? 0 : 1;
} finally {
  await stack.stop();
  rmSync(reportDir, { recursive: true, force: true });
}
process.exit(exitCode);
