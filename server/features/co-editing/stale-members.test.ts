/**
 * Who holds a slot on a shared copy, and which tree a copy writes (backlog shared-file-stale-slots-wedge and
 * shared-file-write-not-on-disk, 2026-12-13/14). Before: an agent stayed on a copy until it released with "leave",
 * so finished and dead subagents kept all three slots ("too_many: 3 agents already share this file") and the file
 * stayed shared for good (write_file refused, open_shared_file refused, claim_region `not_joined`); and every copy of a
 * project was opened from and written to one folder, whichever tree readied co-editing first.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { DiskConflict, etagOf, localDisk, type CoEditDiskPort } from './ports.ts';
import { CoEditService, MEMBER_IDLE_MS, type CoEditAgent } from './service.ts';
import { CoEditError } from './types.ts';

const TEXT = 'line-a\nline-b\nline-c\n';
const MINUTE = 60_000;

function memoryDisk(files: Record<string, string>): CoEditDiskPort {
  return {
    read: (file) =>
      Promise.resolve({ text: files[file] ?? '', etag: file in files ? etagOf(files[file] ?? '') : null }),
    write(file, text, baseEtag) {
      if ((file in files ? etagOf(files[file] ?? '') : null) !== baseEtag)
        return Promise.reject(new DiskConflict(file));
      files[file] = text;
      return Promise.resolve({ etag: etagOf(text) });
    },
  };
}

function world(files: Record<string, string> = { 'a.ts': TEXT }) {
  const clock = { now: 0 };
  const service = new CoEditService({
    now: () => clock.now,
    project: () => ({ root: '/p', disk: memoryDisk(files), git: null, checks: null }),
  });
  const agent = (id: string): CoEditAgent => ({ id, name: id, featureId: 'f' });
  return { clock, files, service, agent };
}

const refusal = async (work: Promise<unknown>): Promise<string | null> => {
  try {
    await work;
    return null;
  } catch (error) {
    return error instanceof CoEditError ? error.code : String(error);
  }
};

const temps: string[] = [];
afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('the slots on a shared copy', () => {
  it('frees the slot of an agent idle for ten minutes with no claim: a fourth agent joins', async () => {
    const { clock, service, agent } = world();
    for (const id of ['a', 'b', 'c']) await service.open('p', 'a.ts', agent(id));
    expect(await refusal(service.open('p', 'a.ts', agent('d')))).toBe('too_many');
    clock.now = 5 * MINUTE;
    service.get('p', 'a.ts')?.drain('a');
    clock.now = MEMBER_IDLE_MS + 1;
    expect(await refusal(service.open('p', 'a.ts', agent('d')))).toBeNull();
    expect(service.get('p', 'a.ts')?.agents()).toEqual(['a', 'd']);
  });

  it('keeps the slot of an agent whose claim is still live, however long since its last call', async () => {
    const { clock, service, agent } = world();
    for (const id of ['a', 'b', 'c']) await service.open('p', 'a.ts', agent(id));
    service.get('p', 'a.ts')?.claim('a', { excerpt: 'line-a' }, 15 * MINUTE);
    clock.now = 12 * MINUTE;
    expect(await refusal(service.open('p', 'a.ts', agent('d')))).toBeNull();
    expect(service.get('p', 'a.ts')?.agents()).toEqual(['a', 'd']);
  });

  it('ends a copy whose agents have all gone, so a file not on disk can be written directly', async () => {
    const { clock, files, service, agent } = world({});
    await service.open('p', 'game/src/walk/new.ts', agent('a'));
    await service.open('p', 'game/src/walk/new.ts', agent('b'));
    expect(service.isShared('p', 'game/src/walk/new.ts')).toBe(true);
    clock.now = MEMBER_IDLE_MS;
    expect(service.isShared('p', 'game/src/walk/new.ts')).toBe(false);
    expect(service.list('p')).toEqual([]);
    expect(files).toEqual({});
  });

  it('takes an ended agent off every copy; the last one out writes what was unwritten, and the copy ends', async () => {
    const { files, service, agent } = world({ 'a.ts': TEXT, 'b.ts': TEXT });
    await service.open('p', 'a.ts', agent('a'));
    await service.open('p', 'a.ts', agent('b'));
    const b = await service.open('p', 'b.ts', agent('a'));
    const claim = b.claim('a', { excerpt: 'line-b' });
    b.edit('a', { claimId: claim.id, oldText: 'line-b', newText: 'line-B' });
    await service.leaveEverywhere('a');
    expect(service.get('p', 'a.ts')?.agents()).toEqual(['b']);
    expect(service.get('p', 'b.ts')).toBeNull();
    expect(files['b.ts']).toBe('line-a\nline-B\nline-c\n');
    expect(service.isShared('p', 'b.ts')).toBe(false);
  });

  it('PROPERTY: a newcomer is let in exactly when fewer than three agents are still there', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({ idleFor: fc.integer({ min: 0, max: 20 * MINUTE }), claims: fc.boolean() }), {
          minLength: 3,
          maxLength: 3,
        }),
        async (members) => {
          const { clock, service, agent } = world();
          const ids = ['a', 'b', 'c'];
          for (const id of ids) await service.open('p', 'a.ts', agent(id));
          const end = 21 * MINUTE;
          const order = members.map((member, i) => ({ ...member, id: ids[i] ?? '', excerpt: `line-${ids[i] ?? ''}` }));
          for (const member of [...order].sort((x, y) => y.idleFor - x.idleFor)) {
            clock.now = end - member.idleFor;
            const file = service.get('p', 'a.ts');
            file?.drain(member.id);
            if (member.claims) file?.claim(member.id, { excerpt: member.excerpt }, 15 * MINUTE);
          }
          clock.now = end;
          const still = order.filter((m) => m.idleFor < MEMBER_IDLE_MS || (m.claims && m.idleFor < 15 * MINUTE));
          const refused = await refusal(service.open('p', 'a.ts', agent('d')));
          expect(refused).toBe(still.length >= 3 ? 'too_many' : null);
          if (refused === null)
            expect([...(service.get('p', 'a.ts')?.agents() ?? [])].sort()).toEqual(
              [...still.map((m) => m.id), 'd'].sort(),
            );
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('the tree a shared copy belongs to', () => {
  it('opens, writes and guards each tree’s copy in that tree only, making the folders a new file needs', async () => {
    const main = await mkdtemp(path.join(tmpdir(), 'co-edit-main-'));
    const lane = await mkdtemp(path.join(tmpdir(), 'co-edit-lane-'));
    temps.push(main, lane);
    const service = new CoEditService({
      now: () => 0,
      project: (_projectId, space) => {
        const root = space === '' ? main : space;
        return { root, disk: localDisk(root), git: null, checks: null };
      },
    });
    const file = 'game/src/drive/vehicle.ts';
    const folders = await service.open('p', file, { id: 'parent', name: 'parent', featureId: 'project:p' });
    const own = await service.open('p', file, { id: 'worker', name: 'worker', featureId: 'lane:l' }, lane);
    expect(own).not.toBe(folders);
    expect(service.isShared('p', file)).toBe(true);
    expect(service.isShared('p', file, lane)).toBe(true);
    const claim = own.claim('worker', { excerpt: '' });
    own.edit('worker', { claimId: claim.id, oldText: '', newText: 'export const speed = 1;\n' });
    expect(await own.write('worker')).toBe(1);
    expect(own.diskPath).toBe(path.join(lane, file));
    expect(await readFile(path.join(lane, file), 'utf8')).toBe('export const speed = 1;\n');
    expect(await refusal(readFile(path.join(main, file), 'utf8'))).toMatch(/ENOENT/);
    await service.leave('p', file, 'worker', lane);
    expect(service.isShared('p', file, lane)).toBe(false);
    expect(service.isShared('p', file)).toBe(true);
  });
});
