/**
 * verify-co-editing (A4g.9; ledger T1): three scripted agents edit one file through the agent's co-edit tools, against
 * a real git repository, the real typecheck (`tsc`) and real `node --test` runs (./verify-world.ts).
 *
 * | Check | Claim | Mutant (must make it fail) |
 * | --- | --- | --- |
 * | anchor | an insert above another agent's region keeps that region on its text; a range edit written against an older revision lands where it was meant | line-number anchoring |
 * | expiry | a claim expires, and a second agent then takes the region (the first is refused its stale claim) | claims that never expire |
 * | checksForAll | after every change the typecheck and the affected tests re-run, and EVERY agent on the file gets the result | results shown only to the editing agent |
 * | sharedOnly | the only disk write and commit come through the shared copy; a direct write or commit is refused | a guard that lets a direct write through |
 * | supervisor | the supervisor puts 2 agents of one feature on one file; a 3rd may join, a 4th and another feature's agent are refused | a policy without the cap |
 *
 * The runner is scripts/verify/co-editing.ts.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { CoEditEventListing } from '@cuckcode/agent-runtime/tools';
import { CheckFailed, expect, must, refused, settled, withWorld } from './verify-support.ts';
import { FEATURE, FILE, PRICING, PROJECT, TAX_FUNCTION, git, type WorldOptions } from './verify-world.ts';

/** anchor: an insert above another agent's region keeps its anchor. */
async function anchor(options: WorldOptions): Promise<void> {
  await withWorld({ ...options, checks: false }, async ({ agents: { ann, bo } }) => {
    const opened = await bo.tools.open('bo', FILE);
    await ann.tools.open('ann', FILE);
    const { claim: tax } = await bo.tools.claim('bo', {
      path: FILE,
      excerpt: TAX_FUNCTION.trimEnd(),
      note: 'tax rate',
    });
    await ann.tools.claim('ann', { path: FILE, excerpt: 'export function base(price: number): number {' });
    // Bo reads the offsets of `1.1` at the revision he opened, before Ann's insert lands.
    const rateAt = PRICING.indexOf('1.1');
    const header = '// Prices in cents.\n// Rounded to two places.\n// Owned by billing.\n';
    await ann.tools.edit('ann', { path: FILE, revision: opened.revision + 0, from: 0, to: 0, insert: header });
    const view = await bo.tools.open('bo', FILE);
    const mine = view.claims.find((claim) => claim.id === tax.id);
    expect(mine !== undefined, 'Bo’s claim survived Ann’s insert');
    const region = view.text.slice(mine?.start ?? 0, mine?.end ?? 0);
    expect(
      region === TAX_FUNCTION.trimEnd(),
      `Bo’s claim still covers the tax function, got ${JSON.stringify(region.slice(0, 60))}`,
    );
    expect((mine?.start ?? 0) === tax.start + header.length, 'the claim moved by exactly the inserted characters');
    expect((mine?.startLine ?? 0) === tax.startLine + 3, 'its line moved by the three inserted lines');
    await bo.tools.edit('bo', { path: FILE, revision: opened.revision, from: rateAt, to: rateAt + 3, insert: '1.2' });
    const after = await ann.tools.open('ann', FILE);
    expect(after.text === `${header}${PRICING.replace('1.1', '1.2')}`, 'both edits landed where they were meant');
  });
}

/** expiry: a claim expires, then a second agent takes the region. */
async function expiry(options: WorldOptions): Promise<void> {
  await withWorld({ ...options, checks: false }, async (world) => {
    const { ann, cy } = world.agents;
    await ann.tools.open('ann', FILE);
    await cy.tools.open('cy', FILE);
    const excerpt = '  const rate = 0.9;';
    const first = await ann.tools.claim('ann', { path: FILE, excerpt, ttlSeconds: 5 });
    await refused(cy.tools.claim('cy', { path: FILE, excerpt }), 'held', 'Cy claims Ann’s live region');
    world.clock.now += 6_000;
    const taken = await must(
      cy.tools.claim('cy', { path: FILE, excerpt, note: 'discount' }),
      'Cy takes the lapsed region',
    );
    expect(taken.claim.mine && taken.claim.start === first.claim.start, 'Cy took the lapsed region');
    await refused(
      ann.tools.edit('ann', { path: FILE, claimId: first.claim.id, oldText: '0.9', newText: '0.8' }),
      'not_claimed',
      'Ann edits through her expired claim',
    );
    const told = (await ann.tools.open('ann', FILE)).events.some((e) => e.kind === 'expired');
    expect(told, 'Ann was told her claim expired');
  });
}

const checkedRevisions = (events: readonly CoEditEventListing[]): string[] =>
  events.filter((e) => e.kind === 'checked').map((e) => e.text);

/** checksForAll: every change re-runs the checks and every agent on the file receives the result. */
async function checksForAll(options: WorldOptions): Promise<void> {
  await withWorld(options, async (world) => {
    const { ann, bo, cy } = world.agents;
    for (const agent of [ann, bo, cy]) await agent.tools.open(agent.id, FILE);
    const { claim: a } = await ann.tools.claim('ann', { path: FILE, excerpt: '  return price;' });
    const { claim: b } = await bo.tools.claim('bo', { path: FILE, excerpt: '  const rate = 0.9;' });
    const steps: readonly {
      readonly who: typeof ann;
      readonly claim: string;
      readonly old: string;
      readonly next: string;
      readonly expect: string;
    }[] = [
      {
        who: ann,
        claim: a.id,
        old: 'return price;',
        next: 'return price as unknown as string;',
        expect: 'typecheck failed, tests passed',
      },
      {
        who: ann,
        claim: a.id,
        old: 'return price as unknown as string;',
        next: 'return price;',
        expect: 'typecheck passed, tests passed',
      },
      { who: bo, claim: b.id, old: '0.9', next: '0.8', expect: 'typecheck passed, tests failed' },
      { who: bo, claim: b.id, old: '0.8', next: '0.9', expect: 'typecheck passed, tests passed' },
    ];
    for (const step of steps) {
      const done = await step.who.tools.edit(step.who.id, {
        path: FILE,
        claimId: step.claim,
        oldText: step.old,
        newText: step.next,
      });
      await settled(world);
      const line = `revision ${String(done.revision)}: ${step.expect} (1 files)`;
      for (const agent of [ann, bo, cy]) {
        const got = checkedRevisions((await agent.tools.open(agent.id, FILE)).events);
        expect(
          got.includes(line),
          `${agent.name} received "${line}" after ${step.who.name}’s change; got ${JSON.stringify(got)}`,
        );
      }
    }
    // All three at once, each against the revision they all read: every edit lands, one run answers the burst.
    await cy.tools.claim('cy', { path: FILE, excerpt: '  const rate = 1.1;' });
    const read = await cy.tools.open('cy', FILE);
    const at = (needle: string): number => read.text.indexOf(needle);
    const burst = await Promise.all([
      ann.tools.edit('ann', {
        path: FILE,
        revision: read.revision,
        from: at('price;'),
        to: at('price;') + 5,
        insert: 'price + 0',
      }),
      bo.tools.edit('bo', { path: FILE, revision: read.revision, from: at('0.9'), to: at('0.9') + 3, insert: '0.90' }),
      cy.tools.edit('cy', { path: FILE, revision: read.revision, from: at('1.1'), to: at('1.1') + 3, insert: '1.10' }),
    ]);
    await settled(world);
    const final = world.service.get(PROJECT, FILE)?.view();
    const expected = PRICING.replace('return price;', 'return price + 0;')
      .replace('0.9', '0.90')
      .replace('1.1', '1.10');
    expect(final?.text === expected, 'three edits against one revision all landed where they were meant');
    const top = Math.max(...burst.map((b) => b.revision));
    const covered = new Set(final?.lastCheck?.covers ?? []);
    expect(final?.lastCheck?.revision === top && covered.has(top), 'the last run checked the burst’s final revision');
    for (const agent of [ann, bo, cy]) {
      const got = checkedRevisions((await agent.tools.open(agent.id, FILE)).events);
      expect(
        got.some((text) => text.startsWith(`revision ${String(top)}: typecheck passed, tests passed`)),
        `${agent.name} got the burst’s result`,
      );
    }
    const last = world.service.get(PROJECT, FILE)?.view().lastCheck;
    expect(
      JSON.stringify(last?.tests.files) === JSON.stringify(['src/pricing.test.ts']),
      'only the affected tests ran (not words.test.ts)',
    );
  });
}

/** sharedOnly: the only disk write and commit come through the shared copy. */
async function sharedOnly(options: WorldOptions): Promise<void> {
  await withWorld({ ...options, checks: false }, async (world) => {
    const { ann, bo } = world.agents;
    await ann.tools.open('ann', FILE);
    await bo.tools.open('bo', FILE);
    const { claim } = await ann.tools.claim('ann', { path: FILE, excerpt: '  const rate = 1.1;' });
    await ann.tools.edit('ann', { path: FILE, claimId: claim.id, oldText: '1.1', newText: '1.1 /* checked */' });
    const direct = await bo.host.call(
      { id: 'w', tool: 'fs.write', input: { path: FILE, content: 'export {};\n' } },
      { grant: true },
    );
    expect(
      !direct.ok && direct.error.code === 'protected_path' && direct.error.details?.['reason'] === 'shared_copy',
      'Bo’s direct write is refused',
    );
    const commit = await bo.host.call(
      { id: 'c', tool: 'git.commit', input: { message: 'feat: sneak' } },
      { grant: true },
    );
    expect(
      !commit.ok && commit.error.code === 'protected_path',
      'a direct commit that would stage the shared file is refused',
    );
    const other = await bo.host.call(
      { id: 'o', tool: 'fs.write', input: { path: 'src/notes.md', content: 'hi\n' } },
      { grant: true },
    );
    expect(other.ok, 'a file nobody shares is still written directly');
    const disk = await readFile(path.join(world.root, FILE), 'utf8');
    expect(disk === PRICING, 'nothing reached the disk before the shared copy wrote it');
    const done = await ann.tools.release('ann', {
      path: FILE,
      then: 'commit',
      message: 'feat(pricing): note the checked rate',
    });
    const text = world.service.get(PROJECT, FILE)?.text ?? '';
    expect(
      done.commit !== null && (await readFile(path.join(world.root, FILE), 'utf8')) === text,
      'the shared copy wrote the disk',
    );
    expect(git(world.root, 'show', 'HEAD:src/pricing.ts') === text, 'the commit holds the shared copy');
    expect(
      git(world.root, 'show', '--name-only', '--format=', 'HEAD').trim() === FILE,
      'the commit holds exactly the shared file',
    );
    expect(
      git(world.root, 'log', '-1', '--format=%B').includes('Co-Edited-By: Ann, Bo'),
      'the commit names who edited it',
    );
  });
}

/** supervisor: 2 agents of one feature on one file; a 3rd may join; a 4th and another feature are refused. */
async function supervisor(options: WorldOptions): Promise<void> {
  await withWorld({ ...options, checks: false }, async ({ service, agents: { ann, bo, cy, dee, eve } }) => {
    const plan = service.share(PROJECT, [
      { agentId: 'ann', featureId: FEATURE, files: [FILE, 'src/pricing.test.ts'] },
      { agentId: 'bo', featureId: FEATURE, files: [FILE] },
      { agentId: 'eve', featureId: 'feature-search', files: ['src/words.ts'] },
    ]);
    const groups = plan.groups.map((g) => `${g.path}:${g.agents.join('+')}`);
    expect(
      JSON.stringify(groups) === JSON.stringify([`${FILE}:ann+bo`]),
      `one share group of two: ${JSON.stringify(groups)}`,
    );
    await ann.tools.open('ann', FILE);
    await bo.tools.open('bo', FILE);
    await cy.tools.open('cy', FILE);
    await refused(dee.tools.open('dee', FILE), 'too_many', 'a 4th agent opens the file');
    await refused(eve.tools.open('eve', FILE), 'other_feature', 'another feature’s agent opens the file');
    const big = service.share(
      PROJECT,
      ['a', 'b', 'c', 'd'].map((agentId) => ({ agentId, featureId: FEATURE, files: ['src/x.ts'] })),
    );
    expect(
      big.refused.length === 1 && big.refused[0]?.agentId === 'd' && big.refused[0].reason === 'too_many',
      'a plan’s 4th part is refused',
    );
  });
}

export const CHECKS: Readonly<Record<string, (options: WorldOptions) => Promise<void>>> = {
  anchor,
  expiry,
  checksForAll,
  sharedOnly,
  supervisor,
};

export { CheckFailed };
export { MUTANTS } from './verify-mutants.ts';
