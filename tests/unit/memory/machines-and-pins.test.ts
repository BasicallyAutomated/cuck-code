/**
 * The engine's half of cc/memlane: machine-scoped proposals, the momentary-reading guard, machine profiles in the
 * fixed block, machine notes beside a call, and pinned notes (in the block within a budget, the rest named).
 */
import { describe, expect, it } from 'vitest';
import {
  createMemory,
  firstLine,
  fixedBlock,
  isMomentaryReading,
  machineMemory,
  parseProposals,
  pinMemory,
  pinnedNotes,
  refreshProfile,
  type MemoryDraft,
} from '@cuckcode/memory';
import { caller, engine } from './helpers.ts';

const alice = caller('alice', { machineIds: ['m_box'] });
const draft = (over: Partial<MemoryDraft>): MemoryDraft => ({
  anchor: { kind: 'person', id: 'alice' },
  kind: 'fact',
  categoryId: null,
  text: 'x',
  provenance: { personId: 'alice', sourceId: null, sourceKind: 'person', confidence: 1 },
  toolName: null,
  ...over,
});

describe('machine-scoped proposals', () => {
  const item = (o: Record<string, unknown>) =>
    JSON.stringify([
      { text: 'The box runs Debian 12.', kind: 'fact', scope: 'machine', confidence: 0.9, sourceKind: 'model', ...o },
    ]);

  it('keep a machine note only for one of the source’s machines', () => {
    expect(parseProposals(item({ machineId: 'm_box' }), [], 'x', ['m_box']).proposals[0]).toMatchObject({
      scope: 'machine',
      machineId: 'm_box',
    });
    expect(parseProposals(item({ machineId: 'm_other' }), [], 'x', ['m_box'])).toMatchObject({ dropped: 1 });
    expect(parseProposals(item({}), [], 'x', ['m_box'])).toMatchObject({ dropped: 1 });
  });

  it('drop a reading of the moment, keep the lasting fact', () => {
    for (const reading of [
      'buildhost /home 100% full, 11 GB free',
      '27 GB of swap in use',
      'The load average is 12.4',
      'Memory currently at 92% used',
      'It currently has 3 processes using the GPU',
    ])
      expect(isMomentaryReading(reading), reading).toBe(true);
    for (const lasting of [
      'The disk is 2 TB; /home tends to fill up',
      'The box has 128 GB of RAM and 36 GB of swap',
      'The project currently uses React 19',
    ])
      expect(isMomentaryReading(lasting), lasting).toBe(false);
  });
});

describe('machine profiles and notes', () => {
  it('a machine’s profile includes its tool lessons, one line of it rides the block, the full one comes with a call', async () => {
    const { deps } = engine();
    await createMemory(
      deps.host,
      alice,
      draft({ anchor: { kind: 'machine', id: 'm_box' }, text: 'The box runs Debian 12. Projects live in /srv.' }),
      { kind: 'person', personId: 'alice' },
    );
    await createMemory(
      deps.host,
      alice,
      draft({
        anchor: { kind: 'machine', id: 'm_box' },
        kind: 'tool',
        toolName: 'run_on_machine',
        text: 'run_on_machine needs shell: true on the box.',
      }),
      { kind: 'person', personId: 'alice' },
    );
    const { profile } = await refreshProfile(deps, { kind: 'machine', id: 'm_box' });
    expect(profile?.text).toContain('shell: true');
    const block = await fixedBlock(deps, {
      person: null,
      project: null,
      organization: null,
      machines: [{ id: 'm_box', name: 'box' }],
    });
    expect(block).toContain(`- box (m_box): ${firstLine(profile?.text ?? '')}`);
    const beside = await machineMemory(deps, alice, 'm_box', { query: 'run shell', toolNames: ['run_on_machine'] });
    expect(beside?.profile).toBe(profile?.text);
    expect(beside?.notes).toContain('shell: true');
    // Someone who does not reach the machine gets nothing about it, not even its profile.
    expect(await machineMemory(deps, caller('bob'), 'm_box', { query: 'run' })).toBeNull();
  });
});

describe('pinned notes', () => {
  it('ride the block within the budget, oldest first; the rest are named; unpinned they leave', async () => {
    const { deps, clock } = engine();
    const actor = { kind: 'person', personId: 'alice' } as const;
    const a = await createMemory(
      deps.host,
      alice,
      draft({ text: 'Answer with the command first.', pinned: true }),
      actor,
    );
    clock.advanceDays(1);
    const b = await createMemory(deps.host, alice, draft({ text: 'y'.repeat(300) }), actor);
    await pinMemory(deps.host, alice, b.id, true, actor);
    const anchors = [{ kind: 'person', id: 'alice' } as const];
    const tight = await pinnedNotes(deps, alice, anchors, 100);
    expect(tight.included.map((m) => m.id)).toEqual([a.id]);
    expect(tight.over.map((m) => m.id)).toEqual([b.id]);
    const roomy = await pinnedNotes(deps, alice, anchors);
    const block = await fixedBlock(deps, { person: null, project: null, organization: null, pinned: roomy.included });
    expect(block).toContain('- Answer with the command first.');
    await pinMemory(deps.host, alice, a.id, false, actor);
    expect((await pinnedNotes(deps, alice, anchors)).included.map((m) => m.id)).toEqual([b.id]);
    // Another person's pins never reach alice's block.
    expect((await pinnedNotes(deps, caller('bob'), [{ kind: 'person', id: 'bob' }])).included).toEqual([]);
  });
});
