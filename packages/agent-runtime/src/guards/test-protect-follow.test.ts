/**
 * A test follows the behaviour change the person asked for (2026-12-09), without a card: once the session
 * declared it (`declare_test_update`, whose quote the host checks against the person's own words), the edit of exactly
 * that test goes through, and the turn's end lets its change stand while it still asserts at least as strongly. An
 * undeclared test, a deletion, a `.skip`/`.only` or a removed assertion still needs the person's card; with the
 * project's switch off, every edit of an existing test needs a card, as before.
 */
import { describe, expect, it } from 'vitest';
import { fakePorts, scriptedModel } from '../testing/index.ts';
import type { PreToolCall } from '../quality/ports.ts';
import type { AnyAgentTool } from '../tools/types.ts';
import type { AgentSession } from '../types.ts';
import { createTestProtect, protectedChanges, protectedChangesMessage, type FollowedTests } from './test-protect.ts';

const SESSION: AgentSession = {
  id: 's-1',
  projectId: 'p',
  profile: 'code',
  mode: 'bypass',
  parentId: null,
  subagent: null,
  title: 'work',
  status: 'running',
  ledger: { kind: 'session', projectId: 'p', sessionId: 's-1' },
  createdAt: 0,
  updatedAt: 0,
};
const EDIT = { name: 'edit_file', readOnly: false, effect: 'edit' } as unknown as AnyAgentTool;
const call = (path: string): PreToolCall => ({
  session: SESSION,
  task: 'Make the total round half up instead of down',
  tool: EDIT,
  call: { id: 'c', name: 'edit_file', input: { path, old: 'a', new: 'b' } },
  ports: fakePorts({ model: scriptedModel([]) }),
  signal: new AbortController().signal,
});

const DECLARED = 'tests/total.test.ts';
const OTHER = 'tests/other.test.ts';
const guardWith = (followed: FollowedTests) =>
  createTestProtect({
    followed: () => Promise.resolve(followed),
    existedAtStart: () => Promise.resolve(true),
  });

describe('a test declared to follow the person’s asked-for change', () => {
  it('its edit goes through without a card; an undeclared test is still held, and told the way through', async () => {
    const protect = guardWith({ on: true, paths: new Set([DECLARED]) });
    expect((await protect.check(call(DECLARED))).allow).toBe(true);
    const held = await protect.check(call(OTHER));
    expect(held.allow).toBe(false);
    if (held.allow) throw new Error('not held');
    expect(held.message).toContain('declare_test_update');
  });

  it('with the project’s switch off the declared test is held too (a card for every test edit)', async () => {
    const protect = guardWith({ on: false, paths: new Set([DECLARED]) });
    const held = await protect.check(call(DECLARED));
    expect(held.allow).toBe(false);
    if (held.allow) throw new Error('not held');
    expect(held.message).not.toContain('declare_test_update');
  });

  const BEFORE = [
    "it('rounds down', () => {",
    '  expect(total(2.5)).toBe(2);',
    '  expect(total(3.5)).toBe(3);',
    '});',
    '',
  ].join('\n');
  const AFTER = [
    "it('rounds half up', () => {",
    '  expect(total(2.5)).toBe(3);',
    '  expect(total(3.5)).toBe(4);',
    '});',
    '',
  ].join('\n');
  const end = (after: string | null, followed: ReadonlySet<string>, path = DECLARED) =>
    protectedChanges({
      changes: [{ path, before: BEFORE, after }],
      own: new Set(),
      approved: new Set(),
      testTask: false,
      followed,
    });

  it('at the turn’s end, its new expectation (as strong as the old) stands; undeclared, the same change is a finding', () => {
    expect(end(AFTER, new Set([DECLARED]))).toEqual([]);
    expect(end(AFTER, new Set(), DECLARED).map((finding) => finding.what)).toEqual(['changed']);
    expect(end(AFTER, new Set([DECLARED]), OTHER).map((finding) => finding.path)).toEqual([OTHER]);
  });

  it('a deletion, a .skip, an .only or a removed assertion still needs the card', () => {
    const followed = new Set([DECLARED]);
    const deleted = end(null, followed);
    expect(deleted.map((finding) => `${finding.what}:${String(finding.declared)}`)).toEqual(['deleted:true']);
    const skipped = end(AFTER.replace("it('rounds", "it.skip('rounds"), followed);
    expect(skipped[0]?.flags.map((flag) => flag.kind)).toContain('skipped');
    const only = end(AFTER.replace("it('rounds", "it.only('rounds"), followed);
    expect(only[0]?.flags.map((flag) => flag.kind)).toContain('only');
    const removed = end(AFTER.replace('  expect(total(3.5)).toBe(4);\n', ''), followed);
    expect(removed[0]?.flags.map((flag) => flag.kind)).toContain('removed');
    expect(protectedChangesMessage(removed, null)).toContain('at least as strongly');
  });
});
