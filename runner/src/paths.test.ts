import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isStrictDescendant, resolveProjectDir, resolveRoot } from './paths.ts';
import type { ProjectRef } from './vocabulary.ts';

const OWNER = '6f1d3a52-6a0c-4f2e-9a43-0c8b3f5e2a11';
const PROJECT = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const REF: ProjectRef = { scope: 'org', ownerId: OWNER, projectId: PROJECT };
const UID = process.getuid?.() ?? 1000;

let base: string;
let root: string;

beforeEach(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'cc-runner-paths-'));
  root = path.join(base, 'root');
  await mkdir(root);
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('the project folder', () => {
  it('resolves an existing folder under the root', async () => {
    await mkdir(path.join(root, 'org', OWNER, PROJECT), { recursive: true });
    const real = await resolveRoot(root);
    expect(await resolveProjectDir(real, REF, UID)).toBe(path.join(real, 'org', OWNER, PROJECT));
  });

  it('refuses a missing folder (never creates one, unlike -v)', async () => {
    await expect(resolveProjectDir(await resolveRoot(root), REF, UID)).rejects.toThrow('does not exist');
  });

  it('refuses a project folder that is a symlink out of the root', async () => {
    await mkdir(path.join(root, 'org', OWNER), { recursive: true });
    await mkdir(path.join(base, 'outside'));
    await symlink(path.join(base, 'outside'), path.join(root, 'org', OWNER, PROJECT));
    await expect(resolveProjectDir(await resolveRoot(root), REF, UID)).rejects.toThrow('symlink');
  });

  it('refuses a symlinked owner folder even when it points inside the root', async () => {
    await mkdir(path.join(root, 'org', 'elsewhere', PROJECT), { recursive: true });
    await symlink(path.join(root, 'org', 'elsewhere'), path.join(root, 'org', OWNER));
    await expect(resolveProjectDir(await resolveRoot(root), REF, UID)).rejects.toThrow('symlink');
  });

  it('refuses a folder the sandbox user does not own', async () => {
    await mkdir(path.join(root, 'org', OWNER, PROJECT), { recursive: true });
    await expect(resolveProjectDir(await resolveRoot(root), REF, UID + 1)).rejects.toThrow('not owned');
  });

  it('accepts a root that is itself a symlink (only what is under it must be real)', async () => {
    await mkdir(path.join(root, 'org', OWNER, PROJECT), { recursive: true });
    await symlink(root, path.join(base, 'root-link'));
    const real = await resolveRoot(path.join(base, 'root-link'));
    expect(await resolveProjectDir(real, REF, UID)).toBe(path.join(root, 'org', OWNER, PROJECT));
  });

  it('uses the storage layout for each scope (server/<id>, org/<org>/<id>, person/<person>/<id>)', async () => {
    const zero = '00000000-0000-0000-0000-000000000000';
    await mkdir(path.join(root, 'server', PROJECT), { recursive: true });
    await mkdir(path.join(root, 'person', OWNER, PROJECT), { recursive: true });
    const real = await resolveRoot(root);
    expect(await resolveProjectDir(real, { scope: 'server', ownerId: zero, projectId: PROJECT }, UID)).toBe(
      path.join(real, 'server', PROJECT),
    );
    expect(await resolveProjectDir(real, { scope: 'personal', ownerId: OWNER, projectId: PROJECT }, UID)).toBe(
      path.join(real, 'person', OWNER, PROJECT),
    );
    // The old spelling (`personal/<owner>/<id>`) is not a project folder.
    await mkdir(path.join(root, 'personal', OWNER, 'x'), { recursive: true });
    await expect(
      resolveProjectDir(real, { scope: 'personal', ownerId: OWNER, projectId: PROJECT.replace('1b', '2b') }, UID),
    ).rejects.toThrow('does not exist');
  });

  it('knows a strict descendant', () => {
    expect(isStrictDescendant('/a/b', '/a/b/c')).toBe(true);
    expect(isStrictDescendant('/a/b', '/a/b')).toBe(false);
    expect(isStrictDescendant('/a/b', '/a/bc')).toBe(false);
    expect(isStrictDescendant('/a/b', '/a')).toBe(false);
  });
});
