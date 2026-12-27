import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '../../config/capabilities.ts';
import { REPO_ROOT } from '../lib/paths.ts';
import { capabilityGroups, ownedGroups, withoutMissingFiles } from './remove-feature.ts';

const SOURCE = [
  'export const CAPABILITIES = {',
  '  /**',
  '   * People (the People tab).',
  '   * @feature directory',
  '   */',
  '  people: { presence: true as boolean },',
  '  /** The calendar tab. */',
  '  calendar: {',
  '    editing: true as boolean,',
  '  },',
  '  tasksDemo: { done: true as boolean },',
  '  // @gen:capabilities',
  '} as const;',
].join('\n');

describe('feature:remove › capability groups', () => {
  it('finds each group with its JSDoc span and its @feature tag', () => {
    expect(capabilityGroups(SOURCE)).toEqual([
      { key: 'people', feature: 'directory', from: 1, to: 5 },
      { key: 'calendar', feature: null, from: 6, to: 9 },
      { key: 'tasksDemo', feature: null, from: 10, to: 10 },
    ]);
  });

  it('a feature owns the group keyed by its id (camelCase) or tagged with it', () => {
    expect(ownedGroups(SOURCE, 'calendar').map((group) => group.key)).toEqual(['calendar']);
    expect(ownedGroups(SOURCE, 'directory').map((group) => group.key)).toEqual(['people']);
    expect(ownedGroups(SOURCE, 'tasks-demo').map((group) => group.key)).toEqual(['tasksDemo']);
    // A tagged group belongs to its tag only, whatever its key.
    expect(ownedGroups(SOURCE, 'people')).toEqual([]);
  });

  it('the real file: it finds every group CAPABILITIES has (whichever tabs were removed)', () => {
    const real = readFileSync(path.join(REPO_ROOT, 'config/capabilities.ts'), 'utf8');
    expect(capabilityGroups(real).map((group) => group.key)).toEqual(Object.keys(CAPABILITIES));
  });
});

describe('feature:remove › the flaky-test quarantine', () => {
  const QUARANTINE = JSON.stringify(
    {
      $comment: 'kept',
      entries: [
        { id: 'gone-spec', file: 'tests/e2e/shell/agents.spec.ts', test: '^a$' },
        { id: 'kept-spec', file: 'tests/e2e/chat/keyboard.spec.ts', test: '^b$' },
        { id: 'any-file', file: '**', test: '^$' },
      ],
    },
    null,
    2,
  );

  it('drops an entry whose test file went, and keeps the rest (a glob names no one file)', () => {
    const gone = new Set(['tests/e2e/shell/agents.spec.ts', '**']);
    const pruned = withoutMissingFiles(QUARANTINE, (file) => !gone.has(file));
    expect(pruned.ids).toEqual(['gone-spec']);
    const doc = JSON.parse(pruned.text) as { $comment: string; entries: { id: string }[] };
    expect(doc.$comment).toBe('kept');
    expect(doc.entries.map((entry) => entry.id)).toEqual(['kept-spec', 'any-file']);
  });

  it('leaves the text as it was when every file is still there', () => {
    expect(withoutMissingFiles(QUARANTINE, () => true)).toEqual({ text: QUARANTINE, ids: [] });
  });
});
