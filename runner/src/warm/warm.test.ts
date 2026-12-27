import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildCommands, buildFiles } from './build.ts';
import { interpretDevcontainer, stripJsonc } from './devcontainer.ts';
import { readProjectFile } from './files.ts';
import { warmKey } from './key.ts';
import { readManifests } from './manifests.ts';
import { buildArgv, liveTarget, parseSetup, parseSetupStep, remember } from './setup.ts';
import { tarOf } from './tar.ts';

const PINNED = `docker.io/library/python@sha256:${'a'.repeat(64)}`;
const dirs: string[] = [];
async function project(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'cc-warm-'));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe('warm key', () => {
  const base = { baseRef: PINNED, devcontainerHash: null, setup: [], manifests: { 'requirements.txt': 'x' } };
  it('changes with a manifest, the setup, the devcontainer and the base; nothing else', () => {
    const key = warmKey(base);
    expect(warmKey({ ...base })).toBe(key);
    expect(warmKey({ ...base, manifests: { 'requirements.txt': 'y' } })).not.toBe(key);
    expect(warmKey({ ...base, setup: [{ manager: 'pip', packages: ['six'] }] })).not.toBe(key);
    expect(warmKey({ ...base, devcontainerHash: 'h' })).not.toBe(key);
    expect(warmKey({ ...base, baseRef: `${PINNED}0` })).not.toBe(key);
  });
  it('does not depend on the order manifests were read in', () => {
    expect(warmKey({ ...base, manifests: { a: '1', b: '2' } })).toBe(
      warmKey({ ...base, manifests: { b: '2', a: '1' } }),
    );
  });
});

describe('remembered setup', () => {
  it('parses a step strictly and refuses an option or shell text as a package', () => {
    expect(parseSetupStep({ manager: 'pip', packages: ['six==1.16.0'] })).toEqual({
      manager: 'pip',
      packages: ['six==1.16.0'],
    });
    expect(() => parseSetupStep({ manager: 'pip', packages: ['--index-url=http://x'] })).toThrow();
    expect(() => parseSetupStep({ manager: 'pip', packages: ['six; rm -rf /'] })).toThrow();
    expect(() => parseSetupStep({ manager: 'brew', packages: ['x'] })).toThrow();
    expect(() => parseSetupStep({ manager: 'npm', packages: ['x'], command: 'y' })).toThrow();
  });
  it('remembers a step once, and drops refused entries from a label', () => {
    const one = remember([], { manager: 'npm', packages: ['left-pad'] });
    expect(remember(one, { manager: 'npm', packages: ['left-pad'] })).toHaveLength(1);
    expect(parseSetup(JSON.stringify([...one, { manager: 'pip', packages: ['$(id)'] }]))).toEqual(one);
    expect(parseSetup('not json')).toEqual([]);
  });
  it('builds argv, never a shell line with a package in it (apt passes them as arguments)', () => {
    const apt = buildArgv({ manager: 'apt', packages: ['jq'] });
    expect(apt.at(-1)).toBe('jq');
    expect(apt[2]).not.toContain('jq');
    expect(liveTarget('apt')).toBe('image');
    expect(liveTarget('pip')).toBe('sandbox');
  });
});

describe('devcontainer', () => {
  const yes = () => Promise.resolve(true);
  it('reads JSON with comments and trailing commas', () => {
    expect(JSON.parse(stripJsonc('{ // c\n "a": "x // not a comment", /* b */ "b": [1,], }'))).toEqual({
      a: 'x // not a comment',
      b: [1],
    });
  });
  it('honours a pinned image, env and onCreateCommand, and names what it ignores', async () => {
    const text = JSON.stringify({
      image: PINNED,
      containerEnv: { FOO: 'bar', PATH: '/evil', HTTP_PROXY: 'http://x', SUB: '${localEnv:X}' },
      onCreateCommand: 'pip install six',
      postCreateCommand: 'npm i',
      features: {},
      runArgs: ['--privileged'],
    });
    const dc = await interpretDevcontainer('.devcontainer/devcontainer.json', text, yes);
    expect(dc.image).toBe(PINNED);
    expect(dc.env).toEqual({ FOO: 'bar' });
    expect(dc.onCreate).toEqual([{ shell: 'pip install six' }]);
    expect(dc.honoured).toEqual(['image', 'containerEnv', 'onCreateCommand']);
    expect(dc.ignored.map((entry) => entry.field)).toEqual(
      expect.arrayContaining(['containerEnv', 'postCreateCommand', 'features', 'runArgs']),
    );
  });
  it('refuses a tag-only image and one the runner does not have', async () => {
    const tag = await interpretDevcontainer('d', JSON.stringify({ image: 'python:3.12' }), yes);
    expect(tag.image).toBeNull();
    const missing = await interpretDevcontainer('d', JSON.stringify({ image: PINNED }), () => Promise.resolve(false));
    expect(missing.image).toBeNull();
    expect(missing.ignored[0]?.reason).toMatch(/not on this runner/);
  });
});

describe('project files', () => {
  it('reads a manifest, and refuses one that is a symlink out of the project', async () => {
    const dir = await project();
    const outside = await project();
    await writeFile(path.join(dir, 'requirements.txt'), 'six==1.16.0\n');
    await writeFile(path.join(outside, 'secret'), 'host secret');
    await symlink(path.join(outside, 'secret'), path.join(dir, 'Cargo.lock'));
    await mkdir(path.join(dir, '.devcontainer'));
    const read = await readManifests(dir);
    expect(Object.keys(read.hashes)).toEqual(['requirements.txt']);
    expect(read.installed['requirements.txt']).toBe('six==1.16.0\n');
    expect(read.refused).toEqual([{ path: 'Cargo.lock', reason: 'Cargo.lock is a symlink' }]);
  });
  it('refuses a symlinked folder on the way, and a path with ..', async () => {
    const dir = await project();
    const outside = await project();
    await writeFile(path.join(outside, 'devcontainer.json'), '{}');
    await symlink(outside, path.join(dir, '.devcontainer'));
    expect(await readProjectFile(dir, '.devcontainer/devcontainer.json')).toEqual({
      kind: 'refused',
      reason: '.devcontainer is a symlink',
    });
    expect((await readProjectFile(dir, '../x')).kind).toBe('refused');
  });
});

describe('the build plan', () => {
  it('runs onCreateCommand, then the setup, then the installed manifests', () => {
    const commands = buildCommands({
      onCreate: [{ shell: 'echo hi' }],
      setup: [{ manager: 'pip', packages: ['six'] }],
      installed: { 'requirements.txt': 'x', 'package.json': '{}', 'package-lock.json': '{}' },
    });
    expect(commands.map((argv) => argv[0])).toEqual(['/bin/sh', 'pip', 'pip', 'npm']);
    expect(buildFiles({ 'package.json': '{}' })).toEqual({});
  });
  it('writes a tar the engine can read (header checksum, padding, end blocks)', () => {
    const tar = tarOf({ 'opt/cc-warm/requirements.txt': 'six\n' });
    expect(tar.length).toBe(512 + 512 + 1024);
    expect(tar.subarray(0, 28).toString('utf8')).toBe('opt/cc-warm/requirements.txt');
    let sum = 0;
    for (const [index, byte] of tar.subarray(0, 512).entries()) sum += index >= 148 && index < 156 ? 32 : byte;
    expect(Number.parseInt(tar.subarray(148, 154).toString('utf8'), 8)).toBe(sum);
  });
});
