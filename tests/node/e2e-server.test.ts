/**
 * tests/e2e/server.ts: lanes keep concurrent e2e runs from sharing a build, a port or a report — including a
 * rebrand or Tier-B perf run next to (or right after) a regular one in the same base lane.
 */
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../../scripts/lib/paths.ts';
import { CLI_FIELDS, resolveBaseLane, resolveE2eLane, resolveE2eServer } from '../e2e/server.ts';

describe('e2e lanes', () => {
  it("defaults to 'host' and validates the name (it names directories)", () => {
    expect(resolveBaseLane({})).toBe('host');
    expect(resolveBaseLane({ E2E_LANE: 'agent-7' })).toBe('agent-7');
    for (const bad of ['', '../x', 'Upper', '-x', 'a b']) {
      expect(() => resolveBaseLane({ E2E_LANE: bad }), bad).toThrow(/E2E_LANE/);
    }
  });

  it('rebrand and perf runs get their own lane, derived from the base lane', () => {
    expect(resolveE2eLane({ E2E_LANE: 'x' })).toBe('x');
    expect(resolveE2eLane({ E2E_LANE: 'x', BRAND_FILE: 'tests/fixtures/brands/rebrand.ts' })).toBe('x-rebrand');
    expect(resolveE2eLane({ E2E_LANE: 'x', PW_PERF: '1' })).toBe('x-perf');
    expect(resolveE2eLane({ BRAND_FILE: 'b.ts', PW_PERF: '1' })).toBe('host-rebrand-perf');
    expect(resolveE2eLane({ PW_PERF: '0' })).toBe('host');
  });

  it('every lane owns its build, port and artifact folders', () => {
    const lanes = [{}, { PW_PERF: '1' }, { BRAND_FILE: 'b.ts' }, { E2E_LANE: 'container' }];
    const servers = lanes.map((env) => resolveE2eServer(env));
    for (const key of ['outDir', 'outputDir', 'reportDir', 'port'] as const) {
      expect(new Set(servers.map((server) => server[key])).size, key).toBe(lanes.length);
    }
    expect(resolveE2eServer({ PW_PERF: '1' })).toMatchObject({
      lane: 'host-perf',
      outDir: 'dist/e2e-host-perf',
      outputDir: 'test-results/host-perf',
      reportDir: 'playwright-report/host-perf',
    });
  });

  it('an explicit port wins, and must be a port', () => {
    expect(resolveE2eServer({ E2E_PORT: '24123' }).port).toBe(24_123);
    expect(() => resolveE2eServer({ E2E_PORT: '70000' })).toThrow(/E2E_PORT/);
  });

  it('the CLI prints one field of the lane (package scripts read outDir), with no newline, and refuses others', () => {
    const cli = (field: string, env: Record<string, string> = {}) =>
      spawnSync('node', ['tests/e2e/server.ts', field], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        env: { ...process.env, E2E_LANE: 'cli-test', BRAND_FILE: '', PW_PERF: '', E2E_PORT: '', ...env },
      });
    const server = resolveE2eServer({ E2E_LANE: 'cli-test' });
    for (const field of CLI_FIELDS) {
      const result = cli(field);
      expect(result.status, field).toBe(0);
      expect(result.stdout, field).toBe(server[field]);
    }
    expect(cli('outDir', { PW_PERF: '1' }).stdout).toBe('dist/e2e-cli-test-perf');
    const wrong = cli('port');
    expect(wrong.status).toBe(2);
    expect(wrong.stderr).toMatch(/^usage: node tests\/e2e\/server\.ts <lane\|outDir\|/);
  });
});
