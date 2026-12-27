/**
 * End to end, as a user runs it: build the bundle (`pnpm cli:build` into a temporary folder), write the sample
 * project into a temporary folder, run the BUILT command there with `--mock -p "fix the failing test"`, then run the
 * project's own tests: they failed before and pass after. Also checks what the build ships (notices, publishable
 * metadata named after the brand) and its licence gate.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildCli, isPermissive, packageDirOf } from '../build.ts';
import { COMMAND, envName, PACKAGE } from '../src/brand.ts';
import type { HeadlessResult } from '../src/headless.ts';
import { SAMPLE_DISK_TEST_COMMAND, writeSampleProject } from '../src/sample.ts';

let temp = '';
let bundle = '';
let outdir = '';

beforeAll(async () => {
  temp = await mkdtemp(path.join(os.tmpdir(), 'cli-e2e-'));
  outdir = path.join(temp, 'dist');
  await buildCli(outdir);
  bundle = path.join(outdir, 'cli.js');
}, 120_000);

afterAll(async () => {
  await rm(temp, { recursive: true, force: true });
});

function projectTests(root: string) {
  return spawnSync(SAMPLE_DISK_TEST_COMMAND, { cwd: root, shell: true, encoding: 'utf8', timeout: 60_000 });
}

describe('the built CLI', () => {
  it('fixes the failing test in a real folder: the project’s tests fail before and pass after', async () => {
    const project = path.join(temp, 'tiny-math');
    await writeSampleProject(project);
    expect(projectTests(project).status).not.toBe(0);

    const result = spawnSync(
      process.execPath,
      [
        bundle,
        '--mock',
        '--mock-workspace',
        'in-place',
        '--yes',
        '-p',
        'fix the failing test',
        '--permission-mode',
        'acceptEdits',
        '--allowedTools',
        'test.run',
        '--output-format',
        'json',
      ],
      {
        cwd: project,
        encoding: 'utf8',
        timeout: 90_000,
        env: {
          PATH: process.env['PATH'],
          HOME: temp,
          NO_COLOR: '1',
          [envName('CONFIG_DIR')]: path.join(temp, 'config'),
          [envName('STATE_DIR')]: path.join(temp, 'state'),
        },
      },
    );
    expect(result.stderr).toContain('Mock mode on this folder');
    expect(result.status).toBe(0);
    const output = JSON.parse(result.stdout) as HeadlessResult;
    expect(output).toMatchObject({ subtype: 'success', root: project });
    expect(output.parts.find((part) => part.type === 'test_run')).toMatchObject({ status: 'passed' });

    expect(await readFile(path.join(project, 'src/math.ts'), 'utf8')).toContain('return a + b;');
    const after = projectTests(project);
    expect(after.stdout).toContain('# fail 0');
    expect(after.status).toBe(0);
    // The audit log has one line per action the agent took, and no file contents.
    const audit = await readFile(
      path.join(temp, 'state', 'audit', `${new Date().toISOString().slice(0, 10)}.jsonl`),
      'utf8',
    );
    expect(audit).toContain('"tool":"fs.edit"');
    expect(audit).not.toContain('return a + b');
  }, 120_000);

  it('refuses in-place mock headless without --yes (exit 2, nothing changed)', async () => {
    const project = path.join(temp, 'untouched');
    await writeSampleProject(project);
    const result = spawnSync(
      process.execPath,
      [bundle, '--mock', '--mock-workspace', 'in-place', '-p', 'fix the failing test'],
      {
        cwd: project,
        encoding: 'utf8',
        timeout: 60_000,
        env: {
          PATH: process.env['PATH'],
          HOME: temp,
          NO_COLOR: '1',
          [envName('CONFIG_DIR')]: path.join(temp, 'config2'),
        },
      },
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('add --yes');
    expect(await readFile(path.join(project, 'src/math.ts'), 'utf8')).toContain('return a - b;');
  }, 60_000);

  it('ships notices for every bundled package and publishable metadata named after the brand', async () => {
    const notices = await readFile(path.join(outdir, 'THIRD_PARTY_NOTICES.md'), 'utf8');
    for (const name of ['ink', 'react', 'yoga-layout', 'zod', 'remark-parse', 'highlight.js']) {
      expect(notices).toMatch(new RegExp(`^## ${name.replace('.', '\\.')} \\d`, 'm'));
    }
    const manifest = JSON.parse(await readFile(path.join(outdir, 'package.json'), 'utf8')) as Record<string, unknown>;
    expect(manifest).toMatchObject({ name: PACKAGE, bin: { [COMMAND]: 'cli.js' }, type: 'module' });
    expect(manifest).not.toHaveProperty('dependencies');
    const head = (await readFile(bundle, 'utf8')).slice(0, 20);
    expect(head).toBe('#!/usr/bin/env node\n');
  });
});

describe('the licence gate', () => {
  it('accepts permissive licences and expressions of them, refuses the rest', () => {
    expect(isPermissive('MIT')).toBe(true);
    expect(isPermissive('(MIT OR CC0-1.0)')).toBe(true);
    expect(isPermissive('Apache-2.0 AND MIT')).toBe(true);
    expect(isPermissive('GPL-3.0-only')).toBe(false);
    expect(isPermissive('(GPL-2.0 OR MIT)')).toBe(true);
    expect(isPermissive('MIT AND GPL-3.0')).toBe(false);
    expect(isPermissive('UNKNOWN')).toBe(false);
  });

  it('finds the package an input file belongs to', () => {
    expect(packageDirOf('node_modules/.pnpm/ink@8.0.0/node_modules/ink/build/index.js')).toBe(
      'node_modules/.pnpm/ink@8.0.0/node_modules/ink',
    );
    expect(packageDirOf('node_modules/.pnpm/x/node_modules/@scope/pkg/a.js')).toBe(
      'node_modules/.pnpm/x/node_modules/@scope/pkg',
    );
    expect(packageDirOf('packages/cli/src/main.ts')).toBeNull();
  });
});
