import { describe, expect, it } from 'vitest';
import {
  assignEntry,
  catalogueOf,
  climbLadder,
  DEFAULT_LADDER,
  explainAssignment,
  parseReview,
  parseRouterAnswer,
  reviewEntryFor,
  routerModelFor,
  routerPrompt,
  validateLadder,
  ladderOrderNotes,
  type Ladder,
  type LadderAssignment,
  type LadderEntry,
} from '@cuckcode/model-routing';

const catalogue = catalogueOf();
const nth = (index: number): LadderEntry => {
  const value = DEFAULT_LADDER.entries[index];
  if (value === undefined) throw new Error(`no entry ${String(index)}`);
  return value;
};
const RULE = { tier: 'standard' as const, reason: 'standard: feature in 2 files' };

const at = (id: string): LadderAssignment => {
  const assignment = assignEntry({
    ladder: DEFAULT_LADDER,
    catalogue,
    mode: 'on',
    router: { entryId: id, reason: 'test' },
    agentPick: null,
    personPick: null,
    rule: RULE,
    gate: { frontierEntry: 'person' },
  });
  if (assignment === null) throw new Error('no assignment');
  return assignment;
};

describe('A2.39 the ladder: validation', () => {
  it('accepts the shipped list', () => {
    expect(validateLadder(DEFAULT_LADDER.entries, catalogue)).toEqual([]);
  });

  it('refuses an empty list, a duplicate id, an unknown model, a blank description; a weaker tier after a stronger is only a note', () => {
    expect(validateLadder([], catalogue).map((p) => p.field)).toEqual(['entries']);
    const dup: LadderEntry[] = [nth(0), { ...nth(1), id: nth(0).id }];
    expect(validateLadder(dup, catalogue).map((p) => p.field)).toContain('id');
    const unknown: LadderEntry[] = [{ ...nth(0), modelId: 'nobody/model' }];
    expect(validateLadder(unknown, catalogue).map((p) => p.field)).toEqual(['modelId']);
    const blank: LadderEntry[] = [{ ...nth(0), description: '  ' }];
    expect(validateLadder(blank, catalogue).map((p) => p.field)).toEqual(['description']);
    const backwards: LadderEntry[] = [nth(3), nth(0)];
    // 2026-11-24: the order is the person's. It saves, and the editor shows a note.
    expect(validateLadder(backwards, catalogue)).toEqual([]);
    expect([...ladderOrderNotes(backwards, catalogue).keys()]).toEqual([1]);
  });
});

describe('A2.39 the router prompt and its answer', () => {
  it('lists every open entry in order with its description and examples; frontier only when open', () => {
    const task = { title: 'Fix a test', task: 'The date test fails', role: 'coder', paths: ['src/a.ts'] };
    const closed = routerPrompt(DEFAULT_LADDER, catalogue, task);
    expect(closed.user).toContain('id "haiku-low"');
    expect(closed.user).toContain('rename a prop across two files');
    expect(closed.user.indexOf('haiku-low')).toBeLessThan(closed.user.indexOf('opus-max'));
    expect(closed.user).not.toContain('fable-high');
    expect(routerPrompt(DEFAULT_LADDER, catalogue, task, { frontierEntry: 'large-plan' }).user).toContain('fable-high');
  });

  it('reads an id or a 1-based number; anything else is no answer', () => {
    expect(parseRouterAnswer('```json\n{"entry":"sonnet-high","reason":"verify"}\n```', DEFAULT_LADDER)).toEqual({
      entryId: 'sonnet-high',
      reason: 'verify',
    });
    expect(parseRouterAnswer('{"entry": 1}', DEFAULT_LADDER)?.entryId).toBe('haiku-low');
    expect(parseRouterAnswer('{"entry":"gpt-9"}', DEFAULT_LADDER)).toBeNull();
    expect(parseRouterAnswer('sonnet', DEFAULT_LADDER)).toBeNull();
  });
});

describe('A2.39 assignment by mode', () => {
  const base = { ladder: DEFAULT_LADDER, catalogue, personPick: null, rule: RULE };

  it('on: the router assigns, an agent pick is recorded and not obeyed', () => {
    const a = assignEntry({
      ...base,
      mode: 'on',
      router: { entryId: 'haiku-low', reason: 'a look-up' },
      agentPick: 'opus-max',
    });
    expect(a).toMatchObject({ entryId: 'haiku-low', source: 'router', effort: 'low', tier: 'fast' });
    expect(a?.reason).toContain('the agent asked for opus-max');
  });

  it('off: the agent picks from the list; off the list falls to the rules', () => {
    const picked = assignEntry({
      ...base,
      mode: 'off',
      router: { entryId: 'haiku-low', reason: 'x' },
      agentPick: 'opus-high',
    });
    expect(picked).toMatchObject({ entryId: 'opus-high', source: 'agent' });
    const stranger = assignEntry({ ...base, mode: 'off', router: null, agentPick: 'gpt-9' });
    expect(stranger).toMatchObject({ entryId: 'sonnet-medium', source: 'rule' });
  });

  it('frontier is never assigned without a way in; a person pick opens it', () => {
    const router = assignEntry({
      ...base,
      mode: 'on',
      router: { entryId: 'fable-high', reason: 'big' },
      agentPick: null,
    });
    expect(router?.tier).not.toBe('frontier');
    expect(router?.source).toBe('rule');
    const agent = assignEntry({ ...base, mode: 'off', router: null, agentPick: 'fable-high' });
    expect(agent?.tier).not.toBe('frontier');
    const person = assignEntry({ ...base, mode: 'on', router: null, agentPick: null, personPick: 'fable-high' });
    expect(person).toMatchObject({ entryId: 'fable-high', source: 'person' });
  });
});

describe('A2.39 escalation one entry at a time', () => {
  it('climbs exactly one entry per failure, keeps the failures, and the card says which entry and why', () => {
    const start = at('haiku-low');
    const one = climbLadder(start, DEFAULT_LADDER, catalogue, 'verifier-failed');
    expect(one.kind === 'climb' && one.assignment.entryId).toBe('sonnet-medium');
    if (one.kind !== 'climb') return;
    expect(one.assignment.failures).toEqual({ 'haiku-low': 1 });
    expect(explainAssignment(one.assignment, DEFAULT_LADDER, catalogue)).toBe(
      'entry 2 of 6 (sonnet-medium: Claude Sonnet 5.5, medium effort), escalation: the verifier failed it on haiku-low, up one entry',
    );
  });

  it('frontier opens only after strong failed twice; the top parks', () => {
    const opusHigh = at('opus-high');
    const toMax = climbLadder(opusHigh, DEFAULT_LADDER, catalogue, 'supervisor-stuck');
    expect(toMax.kind === 'climb' && toMax.assignment.entryId).toBe('opus-max');
    if (toMax.kind !== 'climb') return;
    const toFable = climbLadder(toMax.assignment, DEFAULT_LADDER, catalogue, 'verifier-failed');
    expect(toFable.kind === 'climb' && toFable.assignment.entryId).toBe('fable-high');
    if (toFable.kind !== 'climb') return;
    expect(climbLadder(toFable.assignment, DEFAULT_LADDER, catalogue, 'verifier-failed').kind).toBe('park');
  });

  it('a single strong entry is retried once before frontier; a cap parks', () => {
    const short: Ladder = { entries: DEFAULT_LADDER.entries.filter((e) => e.id !== 'opus-max') };
    const start: LadderAssignment = { ...at('opus-high'), index: 3 };
    const first = climbLadder(start, short, catalogue, 'verifier-failed');
    expect(first.kind).toBe('retry');
    if (first.kind !== 'retry') return;
    const second = climbLadder(first.assignment, short, catalogue, 'verifier-failed');
    expect(second.kind === 'climb' && second.assignment.entryId).toBe('fable-high');
    expect(climbLadder(at('sonnet-high'), DEFAULT_LADDER, catalogue, 'verifier-failed', { cap: 'standard' }).kind).toBe(
      'park',
    );
  });

  it('a task with no tests is reviewed by the next entry up; a verdict that cannot be read is not a pass', () => {
    expect(reviewEntryFor(at('sonnet-medium'), DEFAULT_LADDER, catalogue)?.entryId).toBe('sonnet-high');
    expect(reviewEntryFor(at('opus-max'), DEFAULT_LADDER, catalogue)).toBeNull();
    expect(parseReview('{"verdict":"fail","reason":"no file changed"}')).toEqual({
      pass: false,
      reason: 'no file changed',
    });
    expect(parseReview('looks fine')).toBeNull();
  });
});

describe('the router model', () => {
  it('is the configured one when usable, else the first Fast entry, else null', () => {
    const sonnet = 'anthropic/claude-sonnet-5-5';
    expect(routerModelFor(DEFAULT_LADDER, catalogue, {}, sonnet)).toBe(sonnet);
    expect(routerModelFor(DEFAULT_LADDER, catalogue, {}, null)).toBe('anthropic/claude-haiku-5-5');
    expect(routerModelFor(DEFAULT_LADDER, catalogue, {}, 'nobody/none')).toBe('anthropic/claude-haiku-5-5');
    expect(routerModelFor(DEFAULT_LADDER, catalogue, { blocked: () => 'blocked' }, sonnet)).toBe(
      'anthropic/claude-haiku-5-5',
    );
    expect(routerModelFor({ entries: [] }, catalogue, {}, null)).toBeNull();
  });
});
