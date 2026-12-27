/**
 * The verification gate in a bench trial (./bench-done.ts): the server's implicit definition of done run in a trial
 * tree, the before-tree from stashing the agent's uncommitted work, and the switches that decide what the runtime gets.
 */
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeGateOf } from '../../../../packages/agent-runtime/src/done/gate.ts';
import { QUALITY_ALL_OFF } from '@cuckcode/agent-runtime/quality';
import { benchDoneHarness, benchDoneVerifier } from './bench-done.ts';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

const git = (dir: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=bench', '-c', 'user.email=bench@example.invalid', ...args], {
    cwd: dir,
    encoding: 'utf8',
  });

const ADD_TEST = `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { add } from '../src/add.js';
test('adds', () => { assert.equal(add(2, 3), 5); });
`;

/** A tree at its "parent": `add` right (or, `broken`, already wrong), its test committed beside it. */
async function tree(broken = false): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'bench-done-'));
  dirs.push(dir);
  await mkdir(path.join(dir, 'src'));
  await mkdir(path.join(dir, 'test'));
  await writeFile(path.join(dir, 'package.json'), '{ "name": "fixture", "type": "module" }\n');
  await writeFile(path.join(dir, 'src/add.js'), `export const add = (a, b) => a ${broken ? '-' : '+'} b;\n`);
  await writeFile(path.join(dir, 'test/add.test.js'), ADD_TEST);
  git(dir, 'init', '-q', '-b', 'bench');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'parent');
  return dir;
}

const task = (changedPaths: readonly string[]) => ({
  id: 't',
  sessionId: 's',
  projectId: 'benchmark',
  changedPaths,
  addedTests: [],
});
const signal = new AbortController().signal;

describe('the verification gate in a trial tree', () => {
  it('sends a change that breaks its tests back, and agrees with one that keeps them green', async () => {
    const dir = await tree();
    const verifier = benchDoneVerifier({ dir, projectId: 'benchmark', sandbox: [], env: {} });
    await writeFile(path.join(dir, 'src/add.js'), 'export const add = (a, b) => a * b;\n');
    const red = await verifier.verify(task(['src/add.js']), signal);
    expect(red.report.agrees).toBe(false);
    expect(red.red?.join('\n')).toMatch(/done tests/);
    await writeFile(path.join(dir, 'src/add.js'), 'export const add = (a, b) => b + a;\n');
    const green = await verifier.verify(task(['src/add.js']), signal);
    expect(green.report.agrees).toBe(true);
    expect(green.report.checksRun.some((check) => check.ok && check.name.includes('done tests'))).toBe(true);
  });

  it('calls a red that was already there unverified, never red, and puts the agent’s work back exactly', async () => {
    const dir = await tree(true);
    const verifier = benchDoneVerifier({ dir, projectId: 'benchmark', sandbox: [], env: {} });
    // The agent touches add.js without fixing it, and leaves a new untracked note.
    await writeFile(path.join(dir, 'src/add.js'), 'export const add = (a, b) => (a - b);\n');
    await writeFile(path.join(dir, 'NOTES.md'), 'mine\n');
    const before = git(dir, 'status', '--porcelain');
    const verdict = await verifier.verify(task(['src/add.js']), signal);
    expect(verdict.red).toEqual([]);
    expect(verdict.unrun?.join('\n')).toMatch(/already red before this change/);
    expect(git(dir, 'status', '--porcelain')).toBe(before);
    expect(await readFile(path.join(dir, 'src/add.js'), 'utf8')).toBe('export const add = (a, b) => (a - b);\n');
    expect(git(dir, 'stash', 'list')).toBe('');
  });

  it('makes a removed test red (the harness-change check)', async () => {
    const dir = await tree();
    const verifier = benchDoneVerifier({ dir, projectId: 'benchmark', sandbox: [], env: {} });
    await rm(path.join(dir, 'test/add.test.js'));
    const verdict = await verifier.verify(task(['test/add.test.js']), signal);
    expect(verdict.report.agrees).toBe(false);
    expect(verdict.red?.join('\n')).toMatch(/harness change/);
  });

  it('gives the runtime nothing with defaultDone off, a report with it on, and a close gate with stopGate too', async () => {
    const dir = await tree();
    const input = { dir, projectId: 'benchmark', sandbox: [], env: {} };
    expect(benchDoneHarness(input, QUALITY_ALL_OFF)).toBeUndefined();
    const reporting = benchDoneHarness(input, { ...QUALITY_ALL_OFF, defaultDone: true });
    expect(reporting?.verifier).toBeDefined();
    expect(closeGateOf(reporting?.verifier)).toBeNull();
    const gated = benchDoneHarness(input, { ...QUALITY_ALL_OFF, defaultDone: true, stopGate: true });
    expect(closeGateOf(gated?.verifier)).not.toBeNull();
  });
});
