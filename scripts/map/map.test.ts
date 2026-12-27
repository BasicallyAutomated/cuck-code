import { describe, expect, it } from 'vitest';
import { backendGapLine, pruneBackendChecklists, removeBackendEntry } from '../gen/lib/map.ts';
import {
  cardProblems,
  purposeLine,
  replaceCardRegion,
  scaffoldCard,
  SCAFFOLD_MARKER,
  withHandWritten,
} from './card.ts';
import { bulletDoc, offSwitches } from './collect.ts';
import { capabilityProblems, recipeEndingProblems } from './gate.ts';
import { mermaid } from './render.ts';
import { headingAnchor, headingAnchors } from './repo.ts';

const FILLED = {
  Purpose: 'The Tasks tab lists the team’s tasks. Its code is a page over one query of the tasks API.',
  Invariants: '- The URL holds the filter; the query cache holds the list (no other state).',
  Gotchas: '- Its e2e spec pins the mock’s seed: change both together or the counts drift.',
};

describe('cards', () => {
  it('scaffolds a card the gate rejects until its block is written', () => {
    const card = scaffoldCard('tasks', 'Tasks');
    expect(card.startsWith('<!-- feature-file: tasks -->\n')).toBe(true);
    expect(card).toContain(SCAFFOLD_MARKER);
    const problems = cardProblems('tasks', card);
    expect(problems).toHaveLength(3);
    expect(problems[0]).toContain('"## Purpose" is still the scaffold\'s TODO');
    expect(purposeLine(card)).toBe('');
  });

  it('accepts the card once the hand-written block is filled, and keeps the generated region', () => {
    const card = replaceCardRegion(scaffoldCard('tasks', 'Tasks'), 'GENERATED BODY').text;
    const filled = withHandWritten(card, FILLED);
    expect(cardProblems('tasks', filled)).toEqual([]);
    expect(filled).toContain('GENERATED BODY');
    expect(purposeLine(filled)).toBe('The Tasks tab lists the team’s tasks.');
  });

  it('names a missing tag, region, section and a too-short section', () => {
    const problems = cardProblems('tasks', '# Tasks\n\n## Purpose\n\nShort.\n');
    expect(problems).toEqual([
      'docs/map/features/tasks.md: line 1 must be <!-- feature-file: tasks -->',
      'docs/map/features/tasks.md: no <!-- GENERATED:card --> region',
      'docs/map/features/tasks.md: "## Purpose" is too short to be useful',
      'docs/map/features/tasks.md: the hand-written "## Invariants" section is missing',
      'docs/map/features/tasks.md: the hand-written "## Gotchas" section is missing',
    ]);
  });

  it('replaces only the generated region, and reports a card without one', () => {
    const card = [
      '<!-- feature-file: x -->',
      '## Purpose',
      'p',
      '<!-- GENERATED:card -->',
      'old',
      '<!-- /GENERATED -->',
      '',
    ].join('\n');
    const { text, error } = replaceCardRegion(card, 'new');
    expect(error).toBeNull();
    expect(text).toContain('<!-- GENERATED:card -->\n\nnew\n\n<!-- /GENERATED -->');
    expect(text).not.toContain('old');
    expect(replaceCardRegion('no region', 'x').error).toMatch(/needs a <!-- GENERATED:card -->/);
  });
});

describe('recipeEndingProblems', () => {
  it('accepts a recipe that ends with its tests and a Done when line', () => {
    const recipe = '# R\n\n## Steps\n\n1. Do.\n\n## Tests to add\n\n- One.\n\n**Done when:** `pnpm verify` is green.\n';
    expect(recipeEndingProblems('r.md', recipe)).toEqual([]);
  });

  it('names a missing tests section and a missing Done when line', () => {
    const problems = recipeEndingProblems('r.md', '# R\n\n## Steps\n\n1. Do.\n');
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('found "## Steps"');
    expect(problems[1]).toContain('**Done when:**');
  });
});

describe('capabilities', () => {
  const DEFAULTS = { mail: { rules: true, mode: 'all' }, chat: { canvas: true } };

  it('finds the switches a test sets away from their defaults', () => {
    const source =
      "vi.mock('../../config/capabilities.ts', (orig) => withSwitches(orig, { mail: { rules: false, mode: 'all' }, chat: { canvas: true } }));";
    expect(offSwitches(source, DEFAULTS)).toEqual(['mail.rules']);
  });

  it('reads a hand-written mock of the capabilities module too', () => {
    const source =
      "vi.mock('../../config/capabilities.ts', () => ({ CAPABILITIES: { mail: { ...actual, mode: 'none' } } }));";
    expect(offSwitches(source, DEFAULTS)).toEqual(['mail.mode']);
  });

  it('reads a switch’s bullet in its group’s JSDoc, continuation lines included', () => {
    const doc = [
      '  /**',
      '   * Mail.',
      '   *  - `rules`: server-side filters.',
      '   *    Off: no section.',
      '   *  - `mode`: which.',
      '   */',
    ];
    expect(bulletDoc(doc, 'rules')).toBe('`rules`: server-side filters. Off: no section.');
    expect(bulletDoc(doc, 'missing')).toBe('');
  });

  it('asks every switch for an off-state test, unless its JSDoc says why it cannot have one', () => {
    const item = { group: 'mail', key: 'rules', value: 'true', doc: 'Rules.', offTests: [] as string[] };
    const group = (switches: (typeof item)[]) => [{ key: 'mail', owner: 'mail', doc: '', switches }];
    expect(capabilityProblems(group([item]))).toEqual([
      expect.stringMatching(/^config\/capabilities\.ts: mail\.rules has no off-state test: .*pins it to false/u),
    ]);
    expect(capabilityProblems(group([{ ...item, offTests: ['tests/unit/mail/rules-off.test.tsx'] }]))).toEqual([]);
    expect(capabilityProblems(group([{ ...item, doc: 'Rules. No off-state test: read only by the build.' }]))).toEqual(
      [],
    );
  });

  it('asks no off-state test of a group whose tab is not shipped (its tests went with the tab)', () => {
    const item = { group: 'mail', key: 'rules', value: 'true', doc: 'Rules.', offTests: [] as string[] };
    const groups = [{ key: 'mail', owner: 'mail', doc: '', switches: [item] }];
    expect(capabilityProblems(groups, new Set(['chat']))).toEqual([]);
    expect(capabilityProblems(groups, new Set(['chat', 'mail']))).toHaveLength(1);
    expect(
      capabilityProblems([{ key: 'mail', owner: null, doc: '', switches: [item] }], new Set(['chat'])),
    ).toHaveLength(1);
    // A tab's switch in a shared group names its tab in its own doc.
    const tabSwitch = { ...item, doc: 'Rules. Its tests are the Mail tab’s (@feature mail).' };
    expect(
      capabilityProblems([{ key: 'shared', owner: null, doc: '', switches: [tabSwitch] }], new Set(['chat'])),
    ).toEqual([]);
  });
});

describe('headings and graphs', () => {
  it('builds GitHub anchors', () => {
    expect(headingAnchor('Route registry (feature manifests)')).toBe('route-registry-feature-manifests');
    expect([...headingAnchors('# A\n\n```md\n# Not\n```\n\n## `code` B\n')]).toEqual(['a', 'code-b']);
  });

  it('draws one arrow per pair, labelled with every kind', () => {
    const graph = mermaid(
      [
        { from: 'mail', to: 'files', kind: 'api', via: 'x', files: [] },
        { from: 'mail', to: 'files', kind: 'link', via: 'y', files: [] },
      ],
      ['mail', 'files'],
    );
    expect(graph.split('\n').filter((line) => line.includes('-->'))).toHaveLength(1);
    expect(graph).toContain('|api, link|');
  });
});

describe('the generators’ backend lines', () => {
  const FILE = [
    'export const BACKEND_CHECKLISTS = {',
    "  aApi: { contractOnly: 'x' },",
    '  bApi: {',
    "    checklists: ['docs/recipes/x.md#y'],",
    '  },',
    "  cApi: { gap: 'z' },",
    '  // @gen:backend-checklists',
    '};',
  ].join('\n');

  it('removes a one-line entry and a block entry, and leaves the rest', () => {
    expect(removeBackendEntry(FILE, 'aApi')).not.toContain('aApi');
    const withoutB = removeBackendEntry(FILE, 'bApi');
    expect(withoutB).not.toContain('bApi');
    expect(withoutB).not.toContain('checklists: [');
    expect(withoutB).toContain("  cApi: { gap: 'z' },");
    expect(removeBackendEntry(FILE, 'nopeApi')).toBe(FILE);
  });

  it('drops checklist references into deleted docs, and turns an entry left with none into a gap', () => {
    const text = [
      'export const BACKEND_CHECKLISTS = {',
      "  aApi: { checklists: ['docs/recipes/gone.md#x', 'docs/recipes/kept.md#y'] },",
      "  dApi: { checklists: ['docs/recipes/gone.md#z'] },",
      '  bApi: {',
      '    checklists: [',
      "      'docs/recipes/gone.md#a',",
      "      'docs/recipes/kept.md#b',",
      '    ],',
      '  },',
      '  eApi: {',
      "    checklists: ['docs/recipes/gone.md#c'],",
      '  },',
      '};',
    ].join('\n');
    const pruned = pruneBackendChecklists(text, ['docs/recipes/gone.md']);
    expect(pruned).not.toContain('gone.md');
    expect(pruned).toContain("  aApi: { checklists: ['docs/recipes/kept.md#y'] },");
    expect(pruned).toMatch(/^ {2}dApi: \{ gap: '.+' \},$/m);
    expect(pruned).toContain("    checklists: [\n      'docs/recipes/kept.md#b',\n    ],");
    expect(pruned).toMatch(/^ {2}eApi: \{ gap: '.+' \},$/m);
    expect(pruneBackendChecklists(text, ['docs/recipes/other.md'])).toBe(text);
  });

  it('writes a gap line for a new API', () => {
    expect(backendGapLine('tasksApi', "Bob's tasks")).toBe(
      "tasksApi: { gap: 'What a server must do for Bob’s tasks beyond storing it: not written down yet.' },",
    );
  });
});
