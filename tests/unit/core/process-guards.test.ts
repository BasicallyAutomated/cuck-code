import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

// The engine must survive a rejected promise nobody awaited (the database guard's timeout crashed apphost 8 times).
const script = (install: boolean) => `
  ${install ? 'const { keepRunningOnUnhandledRejections } = await import(process.env.GUARDS); keepRunningOnUnhandledRejections();' : ''}
  Promise.reject(new Error('nobody awaited me'));
  setTimeout(() => { console.log('still-running'); }, 200);
`;

function run(install: boolean) {
  return spawnSync(process.execPath, ['--input-type=module', '-e', script(install)], {
    // A clean env: vitest's own NODE_OPTIONS (its loaders) must not reach the child.
    env: {
      PATH: process.env['PATH'] ?? '',
      GUARDS: pathToFileURL(resolve(process.cwd(), 'server/core/process-guards.ts')).href,
    },
    encoding: 'utf8',
  });
}

describe('the engine keeps running on an unhandled rejection', () => {
  it('logs it and keeps serving', () => {
    const r = run(true);
    expect(r.stdout, r.stderr).toContain('still-running');
    expect(r.stderr).toContain('unhandled rejection (the engine keeps running)');
    expect(r.status).toBe(0);
  });

  it('negative control: without the guard Node exits', () => {
    const r = run(false);
    expect(r.stdout).not.toContain('still-running');
    expect(r.status).not.toBe(0);
  });
});
