/**
 * A3.30, versioned fleet rules (server/features/fleet/rules-version*.ts): a job is stamped with the version active at
 * admission and keeps it; two clients of different versions order the same queue the same way; a rollout needs a
 * placing client that knows the version; a rollback is one call (and one command over the state file) and changes new
 * jobs only.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  clientMayPlace,
  FLEET_RULES,
  lineOrder,
  rankedPriority,
  rulesFor,
  stampJob,
  type RulesClient,
} from '../../../server/features/fleet/rules-version.ts';
import {
  memoryRolloutStore,
  RolloutRefused,
  RulesRollout,
} from '../../../server/features/fleet/rules-version-rollout.ts';
import { fileRolloutStore, parseRollout } from '../../../server/features/fleet/rules-version-store.ts';
import { main as cli } from '../../../server/features/fleet/rules-version-cli.ts';
import type { PlacementJob } from '../../../server/features/fleet/scheduler.ts';

const job = (id: string, priority: PlacementJob['priority'] = 'interactive'): PlacementJob => ({
  id,
  label: id,
  request: { memoryBytes: 1024 ** 3, cores: 1 },
  priority,
  projectId: null,
  machineId: 'rig-a',
  pinReason: null,
  gpu: false,
});

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('fleet rules versions', () => {
  it('lists versions in order, never two with one number', () => {
    const versions = FLEET_RULES.map((rules) => rules.version);
    expect(versions).toEqual([...versions].sort((a, b) => a - b));
    expect(new Set(versions).size).toBe(versions.length);
    expect(() => rulesFor(99)).toThrow(/No fleet rules version 99/);
  });

  it('stamps a job once, with what its version says about the pin, the line and the rank', () => {
    const v1 = stampJob(job('a', 'unblocking'), rulesFor(1));
    expect(v1).toMatchObject({ rulesVersion: 1, spillAfterMs: null, holdsLine: 'queue', priority: 'interactive' });
    const v3 = stampJob(job('b', 'unblocking'), rulesFor(3));
    expect(v3).toMatchObject({ rulesVersion: 3, holdsLine: 'machines', priority: 'unblocking' });
    expect(v3.spillAfterMs).toBeGreaterThan(0);
    // Admitted once: a later stamp under another version changes nothing.
    expect(stampJob(v1, rulesFor(3))).toBe(v1);
  });

  it('two clients of different versions order the same stamped queue the same way', () => {
    const stamped = [
      { ...stampJob(job('late-fix', 'unblocking'), rulesFor(3)), seq: 3 },
      { ...stampJob(job('early-fix', 'unblocking'), rulesFor(1)), seq: 1 },
      { ...stampJob(job('check'), rulesFor(1)), seq: 2 },
    ];
    // Each client sorts by the queue's own data (the stamped rank), whatever its own code would rank.
    const order = (): string[] => [...stamped].sort(lineOrder).map((entry) => entry.id);
    expect(order()).toEqual(['late-fix', 'early-fix', 'check']);
    // The mutant: ranking by the CLIENT's version disagrees (an old client puts the new fix after the check).
    const byClient = (version: number): string[] =>
      [...stamped]
        .map((entry) => ({
          ...entry,
          priority: rankedPriority(rulesFor(version), entry.id.endsWith('fix') ? 'unblocking' : 'interactive'),
        }))
        .sort(lineOrder)
        .map((entry) => entry.id);
    expect(byClient(1)).not.toEqual(byClient(3));
  });

  it('lets a client place only jobs of versions it knows', () => {
    const old: RulesClient = { id: 'old', knows: 2, places: true };
    const runner: RulesClient = { id: 'runner', knows: 3, places: false };
    expect(clientMayPlace(old, { rulesVersion: 2 })).toBe(true);
    expect(clientMayPlace(old, { rulesVersion: 3 })).toBe(false);
    expect(clientMayPlace(runner, { rulesVersion: 1 })).toBe(false);
  });
});

describe('the rollout', () => {
  it('moves new jobs only, and a rollback puts the old version back for the jobs after it', async () => {
    const rollout = new RulesRollout({
      store: memoryRolloutStore({ active: 1, previous: null, history: [] }),
      now: () => new Date(0),
    });
    await rollout.load();
    const before = rollout.admit(job('before'));
    await rollout.rollOut(3, 'test');
    const during = rollout.admit(job('during'));
    await rollout.rollBack('test');
    const after = rollout.admit(job('after'));
    expect([before.rulesVersion, during.rulesVersion, after.rulesVersion]).toEqual([1, 3, 1]);
    expect(rollout.state().history.map((change) => change.kind)).toEqual(['rollout', 'rollback']);
  });

  it('refuses an unknown version, the active one, nothing to roll back to, and a version no placing client knows', async () => {
    const clients: RulesClient[] = [{ id: 'old', knows: 2, places: true }];
    const rollout = new RulesRollout({
      store: memoryRolloutStore({ active: 2, previous: null, history: [] }),
      now: () => new Date(0),
      clients: () => clients,
    });
    await rollout.load();
    await expect(rollout.rollOut(42, 'test')).rejects.toBeInstanceOf(RolloutRefused);
    await expect(rollout.rollOut(2, 'test')).rejects.toThrow(/already active/);
    await expect(rollout.rollBack('test')).rejects.toThrow(/Nothing to roll back/);
    await expect(rollout.rollOut(3, 'test')).rejects.toThrow(/No placing client knows version 3: old \(knows 2\)/);
    clients.push({ id: 'new', knows: 3, places: true });
    await expect(rollout.rollOut(3, 'test')).resolves.toMatchObject({ active: 3, previous: 2 });
    expect(rollout.behind().map((client) => client.id)).toEqual(['old']);
  });

  it('one command over the state file reaches a running server at its next admission', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'fleet-rules-'));
    dirs.push(dir);
    const file = path.join(dir, 'rules.json');
    const lines: string[] = [];
    expect(await cli(['rollout', '1', '--state', file, '--by', 'test'], (line) => lines.push(line))).toBe(0);
    const server = new RulesRollout({ store: fileRolloutStore(file), now: () => new Date(0) });
    await server.load();
    expect(server.admit(job('a')).rulesVersion).toBe(1);
    expect(await cli(['rollout', '3', '--state', file], (line) => lines.push(line))).toBe(0);
    expect(server.admit(job('b')).rulesVersion).toBe(3);
    expect(await cli(['rollback', '--state', file], (line) => lines.push(line))).toBe(0);
    expect(server.admit(job('c')).rulesVersion).toBe(1);
    expect(await cli(['rollout', '9', '--state', file], (line) => lines.push(line))).toBe(1);
    expect(lines.some((line) => line.startsWith('refused: No fleet rules version 9'))).toBe(true);
    expect(parseRollout('{"active":"x"}')).toBeNull();
  });
});
