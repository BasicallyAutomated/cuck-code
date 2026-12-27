/**
 * Local inputs of a new working tree (devices D7), on fixture folders shaped like a real project (a
 * gitignored `RawAssets/` of original assets, generated `games/**\/disc` folders, a space in the folder name): the
 * device's source is set with `tree inputs set`, a new tree gets each input linked (or copied) from it, the links stay
 * out of `git status` (a symlink is a FILE to git, so `.gitignore`'s `RawAssets/` does not cover it), and an input the
 * source lacks, or a device with no source at all, is reported missing: never an error.
 */
import { execFileSync } from 'node:child_process';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { envName } from '../brand.ts';
import {
  linkInputsIntoDeviceTree,
  loadTreeInputs,
  missingInputsOfTree,
  treeInputsMain,
  workerDirOf,
} from './tree-inputs.ts';

const PROJECT = '0b6c7c1e-5a52-4b8e-9d9f-2f2d7e0a9a11';
const made: string[] = [];

function temp(name: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), `${name}-`));
  made.push(dir);
  return dir;
}

function file(at: string, text = 'x'): void {
  mkdirSync(path.dirname(at), { recursive: true });
  writeFileSync(at, text);
}

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });

/** The person's original checkout: the repo plus its 29 GB of ignored data (a few bytes here). */
function sourceCheckout(): string {
  const root = path.join(temp('source'), 'Nested Game');
  file(path.join(root, 'RawAssets', 'part1.bin'), 'disc one');
  file(path.join(root, 'games', 'game1', 'disc', 'track01.bin'));
  file(path.join(root, 'games', 'game2', 'disc', 'track01.bin'));
  file(path.join(root, 'games', 'game2', 'readme.md'));
  return root;
}

/** A fresh working tree of the repo (no ignored data): `.gitignore` names the inputs as folders, as a project does. */
function freshTree(): string {
  const tree = path.join(temp('tree'), 'feat_x');
  mkdirSync(tree, { recursive: true });
  git(tree, 'init', '-q', '-b', 'main');
  file(path.join(tree, '.gitignore'), 'RawAssets/\ngames/**/disc/\n');
  file(path.join(tree, 'games', 'game2', 'readme.md'));
  git(tree, 'add', '.');
  git(tree, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'chore: start');
  return tree;
}

function io(env: Record<string, string>) {
  const out: string[] = [];
  const err: string[] = [];
  return {
    io: {
      env,
      cwd: tmpdir(),
      stdout: { write: (text: string) => out.push(text) },
      stderr: { write: (text: string) => err.push(text) },
    },
    out,
    err,
  };
}

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('local inputs of a new tree (D7)', () => {
  it('links a gitignored RawAssets folder and globbed disc folders from the device’s source; the tree stays clean', async () => {
    const env = { [envName('CONFIG_DIR')]: temp('config') };
    const source = sourceCheckout();
    const set = io(env);
    expect(await treeInputsMain(['set', PROJECT, source], set.io)).toBe(0);
    expect((await loadTreeInputs(workerDirOf(env))).projects[PROJECT]?.root).toBe(source);

    const tree = freshTree();
    const outcome = await linkInputsIntoDeviceTree({
      workerDir: workerDirOf(env),
      projectId: PROJECT,
      treeDir: tree,
      orders: [
        { path: 'RawAssets', mode: 'link' },
        { path: 'games/**/disc', mode: 'link' },
        { path: 'Extras/Box art', mode: 'link' },
      ],
    });
    expect(outcome).toEqual({ linked: ['RawAssets', 'games/**/disc'], missing: ['Extras/Box art'] });
    // Symlinks to the source, at their declared places (each glob match on its own).
    expect(lstatSync(path.join(tree, 'RawAssets')).isSymbolicLink()).toBe(true);
    expect(readlinkSync(path.join(tree, 'RawAssets'))).toBe(path.join(source, 'RawAssets'));
    expect(lstatSync(path.join(tree, 'games', 'game1', 'disc')).isSymbolicLink()).toBe(true);
    expect(lstatSync(path.join(tree, 'games', 'game2', 'disc')).isSymbolicLink()).toBe(true);
    // A tracked file is never replaced.
    expect(lstatSync(path.join(tree, 'games', 'game2', 'readme.md')).isSymbolicLink()).toBe(false);
    // The links are not "uncommitted files": the tree can be wiped without a save/discard question.
    expect(git(tree, 'status', '--porcelain')).toBe('');
    expect(await missingInputsOfTree(tree, ['RawAssets', 'games/**/disc', 'Extras/Box art'])).toEqual([
      'Extras/Box art',
    ]);
  });

  it('never writes through a tracked symlink in the tree: the input is missing and the outside folder untouched', async () => {
    const env = { [envName('CONFIG_DIR')]: temp('config') };
    const discs = path.join(temp('discs'), 'Disc');
    file(path.join(discs, 'track01.bin'));
    const outside = temp('outside');
    const tree = freshTree();
    // A commit added `games2 -> <outside>` (by an agent, say): git checks it out as a symlink.
    symlinkSync(outside, path.join(tree, 'games2'));
    git(tree, 'add', 'games2');
    git(tree, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'chore: a link');
    expect(await treeInputsMain(['set', PROJECT, discs, '--input', 'games2/disc'], io(env).io)).toBe(0);
    for (const mode of ['link', 'copy'] as const) {
      const outcome = await linkInputsIntoDeviceTree({
        workerDir: workerDirOf(env),
        projectId: PROJECT,
        treeDir: tree,
        orders: [{ path: 'games2/disc', mode }],
      });
      expect(outcome).toEqual({ linked: [], missing: ['games2/disc'] });
      expect(readdirSync(outside)).toEqual([]);
    }
  });

  it('reports every input missing, and makes nothing, on a device with no source (never fatal)', async () => {
    const env = { [envName('CONFIG_DIR')]: temp('config') };
    const tree = freshTree();
    const outcome = await linkInputsIntoDeviceTree({
      workerDir: workerDirOf(env),
      projectId: PROJECT,
      treeDir: tree,
      orders: [{ path: 'RawAssets', mode: 'link' }],
    });
    expect(outcome).toEqual({ linked: [], missing: ['RawAssets'] });
    expect(git(tree, 'status', '--porcelain')).toBe('');
  });

  it('copies with copy mode, and takes a per-input folder over the project’s', async () => {
    const env = { [envName('CONFIG_DIR')]: temp('config') };
    const source = sourceCheckout();
    const discs = path.join(temp('elsewhere'), 'Original Discs');
    file(path.join(discs, 'part2.bin'), 'disc two');
    expect(await treeInputsMain(['set', PROJECT, source], io(env).io)).toBe(0);
    expect(await treeInputsMain(['set', PROJECT, discs, '--input', 'RawAssets'], io(env).io)).toBe(0);
    const tree = freshTree();
    const outcome = await linkInputsIntoDeviceTree({
      workerDir: workerDirOf(env),
      projectId: PROJECT,
      treeDir: tree,
      orders: [{ path: 'RawAssets', mode: 'copy' }],
    });
    expect(outcome).toEqual({ linked: ['RawAssets'], missing: [] });
    expect(lstatSync(path.join(tree, 'RawAssets')).isDirectory()).toBe(true);
    expect(lstatSync(path.join(tree, 'RawAssets', 'part2.bin')).isFile()).toBe(true);
  });

  it('refuses a bad project id, a path out of the repository and a source that does not exist', async () => {
    const env = { [envName('CONFIG_DIR')]: temp('config') };
    expect(await treeInputsMain(['set', 'nope', tmpdir()], io(env).io)).toBe(2);
    expect(await treeInputsMain(['set', PROJECT, tmpdir(), '--input', '../up'], io(env).io)).toBe(2);
    expect(await treeInputsMain(['set', PROJECT, path.join(tmpdir(), 'no such folder 9f3')], io(env).io)).toBe(1);
    const listed = io(env);
    expect(await treeInputsMain(['list'], listed.io)).toBe(0);
    expect(listed.out.join('')).toContain('No local input sources');
  });
});
