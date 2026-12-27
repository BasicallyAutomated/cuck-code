/**
 * A background run's outcome (./outcome.ts): a runner that could not start told apart from failing tests, a tree with
 * nothing installed named, and the steps of one run as one output (issue 2026-12-14
 * targeted-tests-vitest-initsuite-crash).
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import type { TestRunOutput } from '../../../packages/tool-host/src/protocol/tools.ts';
import { classifyOutput, mergeOutputs, missingInstall } from './outcome.ts';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function tree(files: Readonly<Record<string, string>>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cc-plan-'));
  dirs.push(dir);
  for (const [file, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), content);
  }
  return dir;
}

const pkg = (body: object): string => JSON.stringify(body);

const output = (over: Partial<TestRunOutput>): TestRunOutput => ({
  status: 'failed',
  summary: { total: 0, passed: 0, failed: 0, skipped: 0, durationMs: 1 },
  suites: [],
  format: 'tap',
  exitCode: 1,
  output: '',
  ...over,
});

describe('a runner that could not start', () => {
  it('is an error that says so, not dozens of failed tests (the 2026-12-14 crash, as plain node printed it)', () => {
    const crashed = output({
      summary: { total: 40, passed: 0, failed: 40, skipped: 0, durationMs: 1 },
      output:
        "TAP version 13\n#     at initSuite (file:///x/vitest/dist/chunks/run.js:2745:23)\n# TypeError: Cannot read properties of undefined (reading 'config')\nnot ok 1 - server/features/code/project-areas.test.ts\n",
    });
    const told = classifyOutput(crashed);
    expect(told.status).toBe('error');
    expect(told.summary.total).toBe(0);
    expect(told.output).toMatch(
      /^The test runner could not start, so no test ran: TypeError: Cannot read properties of undefined \(reading 'config'\)/,
    );
  });

  it('names a module that is not installed, and a TAP runner that reported no test', () => {
    const missing = classifyOutput(
      output({ output: "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'pdf-lib' imported from /s/a.ts\n" }),
    );
    expect(missing.status).toBe('error');
    expect(missing.output).toContain("Cannot find package 'pdf-lib'");
    expect(classifyOutput(output({ output: 'TAP version 13\n' })).output).toMatch(/it reported no test/);
  });

  it('leaves real failures, passes and a run where any test passed alone', () => {
    const failed = output({
      summary: { total: 2, passed: 0, failed: 2, skipped: 0, durationMs: 1 },
      output: 'not ok 1 - adds\nAssertionError: expected 1 to be 2\n',
    });
    expect(classifyOutput(failed)).toBe(failed);
    const partly = output({
      summary: { total: 3, passed: 1, failed: 2, skipped: 0, durationMs: 1 },
      output: 'ERR_MODULE_NOT_FOUND',
    });
    expect(classifyOutput(partly)).toBe(partly);
    const passed = output({ status: 'passed', exitCode: 0 });
    expect(classifyOutput(passed)).toBe(passed);
    // A runner that prints no TAP decides by its exit code: a failure there is a failure.
    const plain = output({ format: 'none', output: 'Tests  1 failed' });
    expect(classifyOutput(plain)).toBe(plain);
  });

  it('names a tree with nothing installed, beside the runner that could not start', async () => {
    const root = await tree({
      'package.json': pkg({ dependencies: { 'pdf-lib': '1' } }),
      'apps/web/package.json': pkg({ devDependencies: { tsx: '4' } }),
      'plain/package.json': pkg({ name: 'p' }),
    });
    expect(await missingInstall(root, 'apps/web')).toMatch(
      /^The project's dependencies are not installed where its tests run/,
    );
    expect(await missingInstall(path.join(root, 'plain'), '.')).toBeNull();
    await mkdir(path.join(root, 'node_modules'));
    expect(await missingInstall(root, 'apps/web')).toBeNull();
  });
});

describe('the steps of one run as one output', () => {
  it('adds the counts and keeps the worst status', () => {
    const merged = mergeOutputs([
      output({ status: 'passed', exitCode: 0, summary: { total: 2, passed: 2, failed: 0, skipped: 0, durationMs: 5 } }),
      output({ summary: { total: 3, passed: 2, failed: 1, skipped: 0, durationMs: 7 }, output: 'b' }),
    ]);
    expect(merged.status).toBe('failed');
    expect(merged.summary).toEqual({ total: 5, passed: 4, failed: 1, skipped: 0, durationMs: 12 });
    expect(merged.exitCode).toBe(1);
  });

  it('passes only when every step passed, and never loses a count (property)', () => {
    const count = fc.nat({ max: 50 });
    const step = fc
      .record({
        status: fc.constantFrom('passed', 'failed', 'error', 'timed_out', 'cancelled'),
        passed: count,
        failed: count,
      })
      .map(({ status, passed, failed }) =>
        output({
          status,
          exitCode: status === 'passed' ? 0 : 1,
          summary: { total: passed + failed, passed, failed, skipped: 0, durationMs: 1 },
        }),
      );
    fc.assert(
      fc.property(fc.array(step, { minLength: 1, maxLength: 6 }), (steps) => {
        const merged = mergeOutputs(steps);
        expect(merged.status === 'passed').toBe(steps.every((one) => one.status === 'passed'));
        expect(merged.summary.total).toBe(steps.reduce((sum, one) => sum + one.summary.total, 0));
        expect(merged.summary.failed).toBe(steps.reduce((sum, one) => sum + one.summary.failed, 0));
      }),
    );
  });
});
