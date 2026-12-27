/**
 * The system a ledger row's call belongs to (./spend-systems.ts): one row of the design's systems table each, the
 * older router calls, and an unmapped feature. The negative control maps the router to the coding agent and expects
 * the same table check to fail.
 */
import { describe, expect, it } from 'vitest';
import {
  otherGroupKey,
  SPEND_SYSTEM_KEYS,
  SPEND_SYSTEM_RULES,
  SPEND_SYSTEMS,
  systemOf,
  systemOfGroupKey,
  type SpendSystemKey,
  type SpendSystemRule,
} from './spend-systems.ts';

type Case = readonly [role: string | null, feature: string | null, reportedBy: string | null, expected: SpendSystemKey];

/** The design's systems table (2026-11-25), row by row. */
const TABLE: readonly Case[] = [
  ['coder', 'agent', null, 'coding-agent'],
  ['planner', 'agent', null, 'coding-agent'],
  ['fast', 'router', null, 'router'],
  ['fast', 'agent', null, 'router-legacy'],
  ['reviewer', 'reviewer', null, 'auto-reviewer'],
  ['reviewer', 'ladder-review', null, 'auto-reviewer'],
  ['reviewer', 'code-review', null, 'auto-reviewer'],
  ['reviewer', 'agent', null, 'auto-reviewer'],
  ['coder', 'verifier', null, 'other-checks'],
  ['coder', 'mutation', null, 'other-checks'],
  ['coder', 'plan-critic', null, 'other-checks'],
  ['coder', 'research', null, 'other-checks'],
  ['coder', 'repro-first', null, 'other-checks'],
  ['coder', 'duplication', null, 'other-checks'],
  ['coder', 'diff-size', null, 'other-checks'],
  ['fast', 'check-planner', null, 'other-checks'],
  ['coder', 'chat', null, 'chat'],
  ['embedder', 'knowledge.embed', null, 'knowledge'],
  ['fast', 'knowledge.rerank', null, 'knowledge'],
  ['summariser', 'agent', null, 'summaries'],
  ['summariser', null, null, 'summaries'],
  ['coder', 'supervisor', null, 'supervisor'],
  ['summariser', 'memory', null, 'memory'],
  ['extractor', 'import', null, 'imports'],
  ['coder', 'evaluations', null, 'evaluations'],
  ['coder', 'engine.claude-code', 'claude-code', 'claude-code'],
  ['coder', 'engine.claude-code', null, 'claude-code'],
  ['coder', 'engine.opencode', 'opencode', 'opencode'],
  ['coder', 'agent', 'opencode', 'opencode'],
  ['coder', 'engine.codex', 'codex', 'codex'],
  ['coder', 'engine.codex', null, 'codex'],
  ['coder', 'coding', null, 'other'],
  ['coder', 'feature-pricing', null, 'other'],
  [null, null, null, 'other'],
];

/** The rows of TABLE the rules answer wrongly (empty: the table holds). */
function failures(rules: readonly SpendSystemRule[]): string[] {
  return TABLE.filter(
    ([role, feature, reportedBy, expected]) => systemOf(role, feature, reportedBy, rules) !== expected,
  ).map(
    ([role, feature, reportedBy, expected]) =>
      `${String(role)}/${String(feature)}/${String(reportedBy)} → ${systemOf(role, feature, reportedBy, rules)}, not ${expected}`,
  );
}

describe('systemOf', () => {
  it('answers every row of the systems table', () => {
    expect(failures(SPEND_SYSTEM_RULES)).toEqual([]);
  });

  it('negative control: a rule list that files the router under the coding agent fails the table', () => {
    const mutant = SPEND_SYSTEM_RULES.map((rule) =>
      rule.system === 'router' ? { ...rule, system: 'coding-agent' as const } : rule,
    );
    expect(failures(mutant)).toEqual(['fast/router/null → coding-agent, not router']);
  });

  it('lists an unmapped feature as `other` by its feature key, and reads the system back from any group key', () => {
    expect(otherGroupKey('coding')).toBe('other:coding');
    expect(otherGroupKey(null)).toBe('other:');
    expect(systemOfGroupKey('other:coding')).toBe('other');
    expect(systemOfGroupKey('router')).toBe('router');
    expect(systemOfGroupKey('not-a-system')).toBeNull();
  });

  it('gives every system one entry with its copy key and a chart slot token', () => {
    expect(SPEND_SYSTEMS.map((system) => system.key)).toEqual([...SPEND_SYSTEM_KEYS]);
    for (const system of SPEND_SYSTEMS) {
      expect(system.colorToken).toBe(`--cc-color-chart-${String(system.slot)}`);
      expect(system.labelKey.startsWith('spend.systems.')).toBe(true);
    }
  });
});
