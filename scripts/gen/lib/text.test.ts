import { describe, expect, it } from 'vitest';
import { componentNames, featureNames, GenError, kebabFromPascal } from './names.ts';
import {
  appendTableRow,
  appendToStringArray,
  endpointIdsOf,
  ensureImport,
  insertAtAnchor,
  isListEntryOf,
  removeFromStringArray,
  removeImportsFrom,
  removeLines,
  removeNamedImport,
  removeTableRows,
} from './text.ts';

describe('names', () => {
  it('derives every spelling from a kebab-case id', () => {
    expect(featureNames('tasks-demo')).toEqual({
      id: 'tasks-demo',
      camel: 'tasksDemo',
      pascal: 'TasksDemo',
      constant: 'TASKS_DEMO',
      title: 'Tasks demo',
      key: "'tasks-demo'",
    });
    expect(featureNames('notes', 'My notes').key).toBe('notes');
    expect(componentNames('DemoThing')).toEqual({ name: 'DemoThing', kebab: 'demo-thing', camel: 'demoThing' });
    expect(kebabFromPascal('HTMLViewer')).toBe('html-viewer');
  });

  it('refuses names that are not kebab-case / PascalCase', () => {
    for (const bad of ['Tasks', 'tasks_demo', 'tasks--demo', '-tasks', '9lives', '']) {
      expect(() => featureNames(bad), bad).toThrow(GenError);
    }
    for (const bad of ['demoThing', 'Demo-Thing', 'D']) expect(() => componentNames(bad), bad).toThrow(GenError);
  });
});

describe('anchors', () => {
  const source = ['const list = [', "  'a',", '  // @gen:items', '];', ''].join('\n');

  it('inserts before the anchor with its indentation, so entries keep their order', () => {
    const once = insertAtAnchor(source, 'items', "'b',", 'x.ts');
    const twice = insertAtAnchor(once, 'items', "'c',", 'x.ts');
    expect(twice).toBe(['const list = [', "  'a',", "  'b',", "  'c',", '  // @gen:items', '];', ''].join('\n'));
  });

  it('refuses a missing or ambiguous anchor', () => {
    expect(() => insertAtAnchor(source, 'other', 'x', 'x.ts')).toThrow(/x\.ts: expected exactly one `@gen:other`/);
    expect(() => insertAtAnchor(`${source}// @gen:items\n`, 'items', 'x', 'x.ts')).toThrow(/found 2/);
    // A longer anchor name is a different anchor.
    expect(() => insertAtAnchor('// @gen:items-more\n', 'items', 'x', 'x.ts')).toThrow(/found 0/);
  });
});

describe('imports and list entries', () => {
  const aggregator = [
    "import { aApi } from './a.ts';",
    'import {',
    '  bHttp,',
    '  bHelper,',
    "} from './http/b.ts';",
    "export * from './b.ts';",
    '',
    'export const ALL = {',
    '  ...aApi,',
    '  ...bHttp,',
    "  'b-key': bHelper,",
    '};',
    '',
  ].join('\n');

  it('removes every import of a module and reports the names it bound', () => {
    const { text, names } = removeImportsFrom(aggregator, './http/b.ts');
    expect(names.sort()).toEqual(['bHelper', 'bHttp']);
    expect(text).not.toContain('./http/b.ts');
    const cleaned = names.reduce((result, name) => removeLines(result, (line) => isListEntryOf(line, name)).text, text);
    expect(cleaned).toContain('  ...aApi,');
    expect(cleaned).not.toMatch(/bHttp|bHelper/);
    expect(removeImportsFrom(aggregator, './b.ts').text).not.toContain("export * from './b.ts'");
  });

  it('list entries match whole identifiers only', () => {
    expect(isListEntryOf('  ...createLabMock(mock),', 'createLabMock')).toBe(true);
    expect(isListEntryOf('  library,', 'library')).toBe(true);
    expect(isListEntryOf("  'tasks-demo': tasksDemo,", 'tasksDemo')).toBe(true);
    expect(isListEntryOf('  ...createLabMocks(seed),', 'createLabMock')).toBe(false);
    expect(isListEntryOf('  const library = 1;', 'library')).toBe(false);
  });

  it('ensureImport then removeNamedImport restores the statement exactly', () => {
    const text = "import { Alpha, Beta } from './ui.ts';\nimport type { T } from './t.ts';\n";
    const added = ensureImport(text, './ui.ts', 'Avocado');
    expect(added).toContain('  Alpha,\n  Avocado,\n  Beta,');
    expect(ensureImport(added, './ui.ts', 'Avocado')).toBe(added);
    expect(removeNamedImport(added, './ui.ts', 'Avocado')).toBe(
      "import {\n  Alpha,\n  Beta,\n} from './ui.ts';\nimport type { T } from './t.ts';\n",
    );
    expect(ensureImport(text, './t.ts', 'U', true)).toContain('import type {\n  T,\n  U,\n}');
    expect(ensureImport(text, './new.ts', 'N', true)).toContain(
      "import type { T } from './t.ts';\nimport type { N } from './new.ts';",
    );
  });
});

describe('arrays, tables and endpoint ids', () => {
  it('appends to and removes from a string array literal', () => {
    const config = "export const FEATURES = ['a', 'b'] as const;\n";
    const added = appendToStringArray(config, 'FEATURES', 'c-d', 'f.ts');
    expect(added).toBe("export const FEATURES = ['a', 'b', 'c-d'] as const;\n");
    expect(() => appendToStringArray(added, 'FEATURES', 'a', 'f.ts')).toThrow(/already lists/);
    expect(removeFromStringArray(added, 'FEATURES', 'c-d', 'f.ts')).toBe(config);
  });

  it('adds a row at the end of the table under a heading, and removes rows by id', () => {
    const doc = ['# Doc', '## Endpoints', '', '| Id | M |', '| --- | --- |', '| `a` | GET |', '', 'After.'].join('\n');
    const added = appendTableRow(doc, '## Endpoints', '| `b` | POST |', 'd.md');
    expect(added.split('\n').slice(3, 7)).toEqual(['| Id | M |', '| --- | --- |', '| `a` | GET |', '| `b` | POST |']);
    expect(removeTableRows(added, 'b').text).toBe(doc);
  });

  it('reads endpoint ids from a contract fragment', () => {
    const contract = [
      "    getThing: endpoint.get('/v1/thing').returns<Thing>(),",
      '    createThing: endpoint',
      "      .post('/v1/things')",
    ].join('\n');
    expect(endpointIdsOf(contract)).toEqual(['getThing', 'createThing']);
  });
});
