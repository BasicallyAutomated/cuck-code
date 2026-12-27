/**
 * A1.5: storage limits per organisation and per person (refused at the byte, never deleting), and the configurable
 * storage root that nothing escapes (decided by real path). The limit tests run on both dialects.
 */
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Principal } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { assertFits, bytesUnder, limitOf, setLimit, usageOf } from './limits.ts';
import { ensureProjectDir, projectDir, resolveInProject, resolveRoot, type ProjectPlace } from './root.ts';

const ORG = '11111111-1111-4111-8111-111111111111';
const PERSON = '22222222-2222-4222-8222-222222222222';
const P1 = '33333333-3333-4333-8333-333333333333';
const P2 = '44444444-4444-4444-8444-444444444444';
const P3 = '55555555-5555-4555-8555-555555555555';

const orgProject: ProjectPlace = { id: P1, scope: 'org', orgId: ORG, ownerId: null };
const personalProject: ProjectPlace = { id: P2, scope: 'personal', orgId: null, ownerId: PERSON };
const serverProject: ProjectPlace = { id: P3, scope: 'server', orgId: null, ownerId: null };

/** The app's one person (the limits' setter), and someone else (refused); `userId` a real account. */
let actorId = PERSON;
const OTHER = '00000000-0000-4000-8000-0000000000ff';
const principal = (local: boolean): Principal => ({
  userId: local ? actorId : OTHER,
  sessionId: local ? actorId : OTHER,
  email: 'x@example.com',
  displayName: 'X',
  emailVerified: true,
  reauthAt: new Date(),
  org: null,
});

describe('the storage root', () => {
  let base: string;
  let root: string;
  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'storage-root-'));
    root = await resolveRoot(join(base, 'root'));
  });
  afterEach(async () => rm(base, { recursive: true, force: true }));

  it('is configurable and created when missing; projects land in their scope’s folder', async () => {
    expect((await readdir(base)).includes('root')).toBe(true);
    expect(await ensureProjectDir(root, orgProject)).toBe(join(root, 'org', ORG, P1));
    expect(await ensureProjectDir(root, personalProject)).toBe(join(root, 'person', PERSON, P2));
    expect(await ensureProjectDir(root, serverProject)).toBe(join(root, 'server', P3));
  });

  it('refuses ids that are not UUIDs (no `..` can be spelled into a project path)', () => {
    expect(() => projectDir(root, { ...orgProject, id: '../../etc' })).toThrow(/Not a project path/);
    expect(() => projectDir(root, { ...orgProject, orgId: '..' })).toThrow(/Not a project path/);
  });

  it('refuses a project folder whose parent is a symlink out of the root, creating nothing there', async () => {
    const outside = join(base, 'outside');
    await mkdir(outside);
    await mkdir(join(root, 'org'), { recursive: true });
    await symlink(outside, join(root, 'org', ORG));
    await expect(ensureProjectDir(root, orgProject)).rejects.toMatchObject({ code: 'forbidden' });
    expect(await readdir(outside)).toEqual([]);
  });

  it('resolves paths inside a project by real path: `..`, absolute paths and symlinks out are refused', async () => {
    const dir = await ensureProjectDir(root, orgProject);
    const outside = join(base, 'outside');
    await mkdir(outside);
    await writeFile(join(outside, 'secret.txt'), 'secret');
    await mkdir(join(dir, 'src'));
    await symlink(join(outside, 'secret.txt'), join(dir, 'link-to-secret'));
    await symlink(outside, join(dir, 'link-to-dir'));
    expect(await resolveInProject(root, orgProject, 'src/new-file.ts')).toBe(join(dir, 'src', 'new-file.ts'));
    for (const bad of ['../x', 'src/../../x', '/etc/passwd', 'link-to-secret', 'link-to-dir/new.txt', 'a\0b']) {
      await expect(resolveInProject(root, orgProject, bad), bad).rejects.toMatchObject({ code: 'forbidden' });
    }
  });
});

describe('storage limits', () => {
  let t: TestServer;
  let base: string;
  let root: string;
  beforeAll(async () => {
    base = await mkdtemp(join(tmpdir(), 'storage-limits-'));
    root = await resolveRoot(join(base, 'root'));
    t = await testServer({ STORAGE_ORG_LIMIT_BYTES: '100' });
    actorId = t.local.userId;
    // Limits name organisations and people by id only (no foreign key): these need no rows.
  });
  afterAll(async () => {
    await t.close();
    await rm(base, { recursive: true, force: true });
  });
  const db = () => t.handle.db;
  const config = () => t.config;

  it('per organisation: the default limit, refused at the byte, measured from the folder', async () => {
    const dir = await ensureProjectDir(root, orgProject);
    await writeFile(join(dir, 'a.bin'), Buffer.alloc(60));
    expect(await usageOf(db(), config(), root, { kind: 'org', id: ORG })).toEqual({
      subject: { kind: 'org', id: ORG },
      usedBytes: 60,
      limitBytes: 100,
    });
    await expect(assertFits(db(), config(), root, orgProject, 40)).resolves.toBeUndefined();
    await expect(assertFits(db(), config(), root, orgProject, 41)).rejects.toMatchObject({ code: 'quota_exceeded' });
  });

  it('per person: no default; the app’s person sets one; lowering it deletes nothing and refuses new bytes', async () => {
    const dir = await ensureProjectDir(root, personalProject);
    await writeFile(join(dir, 'b.bin'), Buffer.alloc(500));
    expect(await limitOf(db(), config(), { kind: 'person', id: PERSON })).toBeNull();
    await expect(assertFits(db(), config(), root, personalProject, 10_000)).resolves.toBeUndefined();
    await expect(
      setLimit(db(), principal(false), { kind: 'person', id: PERSON }, 1060, new Date()),
    ).rejects.toMatchObject({ code: 'forbidden' });
    // Every byte under the root is the one person's (L.14): the organisation project's 60 count too.
    await setLimit(db(), principal(true), { kind: 'person', id: PERSON }, 1060, new Date());
    await expect(assertFits(db(), config(), root, personalProject, 500)).resolves.toBeUndefined();
    await expect(assertFits(db(), config(), root, personalProject, 501)).rejects.toMatchObject({
      code: 'quota_exceeded',
    });
    // Lowered below what is stored: the file stays, its bytes still count, and any new byte is refused.
    await setLimit(db(), principal(true), { kind: 'person', id: PERSON }, 100, new Date());
    expect(await readdir(dir)).toEqual(['b.bin']);
    expect((await usageOf(db(), config(), root, { kind: 'person', id: PERSON })).usedBytes).toBe(560);
    await expect(assertFits(db(), config(), root, personalProject, 1)).rejects.toMatchObject({
      code: 'quota_exceeded',
    });
    // `null`: no limit for this person; `undefined`: back to the default (none for people).
    await setLimit(db(), principal(true), { kind: 'person', id: PERSON }, null, new Date());
    await expect(assertFits(db(), config(), root, personalProject, 10_000)).resolves.toBeUndefined();
    await setLimit(db(), principal(true), { kind: 'person', id: PERSON }, undefined, new Date());
    expect(await limitOf(db(), config(), { kind: 'person', id: PERSON })).toBeNull();
  });

  it('a server-wide project counts toward nobody; a symlink to a big file outside counts nothing', async () => {
    await expect(assertFits(db(), config(), root, serverProject, 10 ** 12)).resolves.toBeUndefined();
    const dir = await ensureProjectDir(root, orgProject);
    const big = join(base, 'big.bin');
    await writeFile(big, Buffer.alloc(10_000));
    await symlink(big, join(dir, 'big-link'));
    expect(await bytesUnder(join(root, 'org', ORG))).toBe(60);
  });

  it('refuses a malformed size or limit', async () => {
    await expect(assertFits(db(), config(), root, orgProject, -1)).rejects.toMatchObject({ code: 'validation' });
    await expect(setLimit(db(), principal(true), { kind: 'org', id: ORG }, 0, new Date())).rejects.toMatchObject({
      code: 'validation',
    });
  });
});
