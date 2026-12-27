import { describe, expect, it } from 'vitest';
import { answer, distance, score, search, type WhereEntry } from './where.ts';

const entry = (kind: WhereEntry['kind'], key: string, names: readonly string[] = [key]): WhereEntry => ({
  kind,
  key,
  names,
  summary: `${key} summary`,
  details: [`details of ${key}`],
});

const INDEX: readonly WhereEntry[] = [
  entry('tab', 'mail', ['mail', 'Mail']),
  entry('capability group', 'mail', ['mail', 'CAPABILITIES.mail']),
  entry('capability', 'mail.rules', ['mail.rules', 'CAPABILITIES.mail.rules']),
  entry('capability', 'mail.signatures', ['mail.signatures']),
  entry('registry', 'workbench-modules', [
    'workbench-modules',
    'Workbench modules',
    'WORKBENCH',
    'add-a-workbench-module',
  ]),
  entry('term', 'Fragment', ['Fragment', 'mock fragment', 'onDemand']),
  entry('script', 'check:docs', ['check:docs']),
  entry('script', 'packages/cli#build', ['packages/cli#build', 'build']),
];

describe('distance', () => {
  it('counts edits and caps them', () => {
    expect(distance('fragment', 'fragment')).toBe(0);
    expect(distance('fragmnt', 'fragment')).toBe(1);
    expect(distance('abc', 'xyz', 2)).toBe(3);
    expect(distance('a', 'abcdefgh', 3)).toBe(4);
  });
});

describe('score', () => {
  it('ranks exact over prefix over word prefix over part over near miss over letters in order', () => {
    const exact = score('mail', 'mail');
    const prefix = score('mail', 'mailbox');
    const word = score('rules', 'mail.rules');
    const part = score('ule', 'mail.rules');
    const near = score('fragmnt', 'fragment');
    const letters = score('mlr', 'mail.rules');
    expect(exact).toBe(100);
    expect(prefix).toBeLessThan(exact);
    expect(word).toBeLessThan(prefix);
    expect(part).toBeLessThan(word);
    expect(near).toBeLessThan(part);
    expect(letters).toBeLessThan(near);
    expect(letters).toBeGreaterThan(0);
  });

  it('ignores case, spaces versus dashes, and a leading pnpm', () => {
    expect(score('Lab Views', 'lab-views')).toBe(100);
    expect(score('pnpm check:docs', 'check:docs')).toBe(100);
  });

  it('matches every word of a multi-word query', () => {
    expect(score('lab view', 'add a lab view')).toBeGreaterThan(0);
    expect(score('zzz qqq', 'add a lab view')).toBe(0);
  });

  it('answers 0 for nothing alike', () => {
    expect(score('calendar', 'mail')).toBe(0);
    expect(score('', 'mail')).toBe(0);
  });
});

describe('search', () => {
  it('puts the tab before its capability group on a tie', () => {
    const [first, second] = search(INDEX, 'mail');
    expect(first?.entry.kind).toBe('tab');
    expect(second?.entry.kind).toBe('capability group');
  });

  it('finds a registry by its export or recipe name', () => {
    expect(search(INDEX, 'WORKBENCH')[0]?.entry.key).toBe('workbench-modules');
    expect(search(INDEX, 'add a workbench module')[0]?.entry.key).toBe('workbench-modules');
  });

  it('finds a glossary term by an alias and a near miss', () => {
    expect(search(INDEX, 'onDemand')[0]?.entry.key).toBe('Fragment');
    expect(search(INDEX, 'fragmnt')[0]?.entry.key).toBe('Fragment');
  });

  it('finds a package script by its bare name', () => {
    expect(search(INDEX, 'build')[0]?.entry.key).toBe('packages/cli#build');
  });

  it('honours the limit', () => {
    expect(search(INDEX, 'mail', 2)).toHaveLength(2);
  });
});

describe('answer', () => {
  it('prints every equally good match in full and the rest in one line each', () => {
    const lines = answer(INDEX, 'mail');
    expect(lines.slice(0, 2)).toEqual(['tab mail', '  details of mail']);
    expect(lines).toContain('capability group mail');
    expect(lines).toContain('Also:');
    expect(lines).toContain('  capability mail.rules: mail.rules summary');
  });

  it('says how to search when nothing matches', () => {
    const [line] = answer(INDEX, 'qqqqqq');
    expect(line).toMatch(/^Nothing matches "qqqqqq"/);
    expect(line).toContain('docs/map/README.md');
  });
});
