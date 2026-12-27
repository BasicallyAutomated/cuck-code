/** A2.28: an invariant registered by `/init` is offered to the gate as a check; a proposed one is not enforced. */
import { FIXTURE_FOLDER } from '../../../fixtures/brands/project-folder.ts';
import {
  InvariantRegistry,
  checkContent,
  forbiddenPathsOf,
  planInit,
  proposeFromIncident,
  type Invariant,
} from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';
import { FIXTURE_FILES, SIGNAL, fixtureSource } from '../repo-map/fixture.ts';

const base = {
  projectId: 'p',
  why: 'w',
  severity: 'error',
  origin: 'manual',
  status: 'accepted',
  createdAt: 1,
} as const;
const inv = (id: string, rule: Invariant['rule'], over: Partial<Invariant> = {}): Invariant => ({
  ...base,
  id,
  title: id,
  rule,
  ...over,
});

describe('checks', () => {
  it('a forbid_pattern names the file and line; a clean file passes; a path outside the glob is not asked', () => {
    const rules = [inv('no-raw-sql', { kind: 'forbid_pattern', pathGlob: 'server/**/*.ts', pattern: 'db\\.raw\\(' })];
    const hit = checkContent(rules, 'server/a/b.ts', 'ok\nconst x = db.raw("select")\n');
    expect(hit).toMatchObject([{ invariantId: 'no-raw-sql', path: 'server/a/b.ts', line: 2 }]);
    expect(checkContent(rules, 'server/a/b.ts', 'fine\n')).toEqual([]);
    expect(checkContent(rules, 'apps/web/x.ts', 'db.raw(1)')).toEqual([]);
  });

  it('a require_pattern fails a file without it; forbid_path flags anything under it', () => {
    const rules = [
      inv('hdr', { kind: 'require_pattern', pathGlob: 'src/**/*.ts', pattern: '^// license' }),
      inv('gen', { kind: 'forbid_path', pathGlob: '**/*.generated.*' }),
    ];
    expect(checkContent(rules, 'src/a.ts', 'x')).toHaveLength(1);
    expect(checkContent(rules, 'src/a.ts', '// license\nx')).toEqual([]);
    expect(checkContent(rules, 'src/s.generated.ts', '// license')).toHaveLength(1);
  });

  it('an unusable pattern says so on every file instead of passing in silence', () => {
    const rules = [inv('bad', { kind: 'forbid_pattern', pathGlob: '**', pattern: '(' })];
    expect(checkContent(rules, 'x.ts', 'anything')[0]?.message).toMatch(/not a usable regular expression/);
  });

  it('a proposed invariant is not enforced until accepted, and the critic hears only accepted forbid_path rules', () => {
    const proposed = inv('p1', { kind: 'forbid_path', pathGlob: 'old/**' }, { status: 'proposed' });
    expect(checkContent([proposed], 'old/x.ts', '')).toEqual([]);
    expect(forbiddenPathsOf([proposed])).toEqual([]);
    expect(forbiddenPathsOf([{ ...proposed, status: 'accepted' }])).toHaveLength(1);
  });

  it('an incident becomes a proposal, never an enforced rule', () => {
    const p = proposeFromIncident({
      id: 'i1',
      projectId: 'p',
      what: 'a raw query leaked a tenant',
      rule: { kind: 'forbid_pattern', pathGlob: '**/*.ts', pattern: 'rawQuery' },
      now: 5,
    });
    expect(p).toMatchObject({ origin: 'incident', status: 'proposed' });
    expect(checkContent([p], 'a.ts', 'rawQuery()')).toEqual([]);
  });
});

describe('registered by /init, offered to the gate', () => {
  it('the generated-files invariant /init proposes becomes a gate check only once accepted', async () => {
    const proposal = await planInit(
      {
        source: fixtureSource(),
        runner: null,
        depth: 'standard',
        projectName: 'fx',
        dataFolder: FIXTURE_FOLDER,
        now: 1,
      },
      SIGNAL,
    );
    const item = proposal.items.find((entry) => entry.kind === 'invariant');
    if (item?.invariant === null || item?.invariant === undefined) throw new Error('/init proposed no invariant');
    const registry = new InvariantRegistry();
    registry.add({ ...item.invariant, id: item.id, projectId: 'p', createdAt: 1 });
    expect(registry.gate()).toEqual([]);
    expect(registry.accept(item.id)).toBe(true);
    const checks = registry.gate();
    expect(checks).toHaveLength(1);
    expect(checks[0]?.appliesTo('src/gen/schema.generated.ts')).toBe(true);
    expect(checks[0]?.run('src/gen/schema.generated.ts', '')).toHaveLength(1);
    expect(checks[0]?.appliesTo('src/real.ts')).toBe(false);
    expect(FIXTURE_FILES['src/gen/schema.generated.ts']).toBeDefined();
  });
});
