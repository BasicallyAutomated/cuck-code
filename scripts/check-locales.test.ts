import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { compareCatalogs, compareEmoji, flatten, parameters, STUB_MARK, stubModule } from './check-locales.ts';

const EN = {
  shell: { title: 'Hello {name}', count: { one: '{count} item', other: '{count} items' } },
  gallery: { demo: 'Demo' },
};

describe('check:locales', () => {
  it('flattens a catalog to dot paths and reads its parameters', () => {
    expect([...flatten(EN).keys()]).toEqual(['shell.title', 'shell.count.one', 'shell.count.other', 'gallery.demo']);
    expect(parameters('{b} and {a} and {b}')).toBe('a,b');
  });

  it('a complete translation passes; untranslated modules are neither required nor allowed', () => {
    const ok = { shell: { title: 'Hallo {name}', count: { one: '{count} Ding', other: '{count} Dinge' } } };
    expect(compareCatalogs(EN, ok, ['gallery'])).toEqual({ errors: [], missing: [], required: 3 });
    expect(compareCatalogs(EN, { ...ok, gallery: { demo: 'x' } }, ['gallery']).errors).toEqual([
      "gallery.demo: module 'gallery' is not translated (UNTRANSLATED_MODULES)",
    ]);
  });

  it('finds missing keys, retired keys, wrong parameters and non-text values', () => {
    const bad = { shell: { title: 'Hallo {nom}', count: { one: 5 }, extra: 'x' } };
    const result = compareCatalogs(EN, bad, ['gallery']);
    expect(result.missing).toEqual(['shell.count.other']);
    expect(result.errors).toEqual([
      'shell.title: parameters {nom} where English has {name}',
      'shell.count.one: not a text',
      'shell.extra: not in the English catalog (retired or misspelled)',
    ]);
  });

  it('a translated emoji module keeps English’s glyphs in order', () => {
    const en = { smileys: [['😀', 'Grinning', 'smile']] };
    expect(compareEmoji(en, { smileys: [['😀', 'Grinsend', 'lächeln']] })).toEqual([]);
    expect(compareEmoji(en, { smileys: [['😂', 'Lachend', 'lachen']] })).toEqual([
      "emoji.smileys: not English's emoji in its order",
    ]);
  });
});

describe('check:locales --write-stubs', () => {
  it('writes a missing leaf as English, marked, at the end of its object, and keeps the rest of the file', () => {
    const source = [
      '/** German. */',
      'export const shell = {',
      "  title: 'Titel', // kept",
      '  nav: {',
      "    home: 'Start',",
      '  },',
      '} as const satisfies Translation<Catalog["shell"]>;',
      '',
    ].join('\n');
    const report = stubModule(source, 'shell', [
      { path: ['nav', 'search'], text: 'Search {name}' },
      { path: ['footer'], text: 'Footer' },
    ]);
    expect(report.stubbed).toEqual(['shell.nav.search', 'shell.footer']);
    expect(report.skipped).toEqual([]);
    expect(report.source).toBe(
      [
        '/** German. */',
        'export const shell = {',
        "  title: 'Titel', // kept",
        '  nav: {',
        "    home: 'Start',",
        `    search: 'Search {name}', ${STUB_MARK}`,
        '  },',
        `  footer: 'Footer', ${STUB_MARK}`,
        '} as const satisfies Translation<Catalog["shell"]>;',
        '',
      ].join('\n'),
    );
  });

  it('adds the comma a last member without one needs, and creates a missing object chain', () => {
    const source = "export const billing = {\n  plans: {\n    title: 'Tarife'\n  }\n};\n";
    const report = stubModule(source, 'billing', [
      { path: ['plans', 'title'], text: 'Plans' },
      { path: ['meters', 'seats', 'label'], text: 'Seats' },
    ]);
    expect(report.stubbed).toEqual(['billing.meters.seats.label']);
    expect(report.skipped).toEqual([{ key: 'billing.plans.title', reason: 'already present' }]);
    expect(report.source).toBe(
      [
        'export const billing = {',
        '  plans: {',
        "    title: 'Tarife'",
        '  },',
        '  meters: {',
        '    seats: {',
        `      label: 'Seats', ${STUB_MARK}`,
        '    },',
        '  },',
        '};',
        '',
      ].join('\n'),
    );
  });

  it('escapes quotes and backslashes in the English text, and never writes into a text', () => {
    const source = "export const ui = {\n  note: 'Text',\n  deep: {\n    a: 'b',\n  },\n};\n";
    const report = stubModule(source, 'ui', [
      { path: ['quote'], text: 'It\'s \\ "fine"' },
      { path: ['note', 'inner'], text: 'x' },
    ]);
    expect(report.source).toContain(`  quote: 'It\\'s \\\\ "fine"', ${STUB_MARK}`);
    expect(report.skipped).toEqual([
      { key: 'ui.note.inner', reason: 'note is a text in this language where English has keys' },
    ]);
  });

  it('says why a module it cannot write is skipped', () => {
    const report = stubModule('export const other = {};\n', 'ui', [{ path: ['a'], text: 'A' }]);
    expect(report.source).toBe('export const other = {};\n');
    expect(report.skipped).toEqual([{ key: 'ui.a', reason: 'no `export const ui` object literal' }]);
  });

  describe('round trip through a real file', () => {
    let dir = '';
    afterEach(() => {
      if (dir !== '') rmSync(dir, { recursive: true, force: true });
    });

    it('a stubbed module compares as complete (nothing missing, no errors) against English', async () => {
      dir = mkdtempSync(path.join(os.tmpdir(), 'check-locales-'));
      const english = { shell: { title: 'Hello {name}', nav: { home: 'Home', search: 'Search' }, count: 'n' } };
      const file = path.join(dir, 'shell.ts');
      writeFileSync(file, "export const shell = {\n  title: 'Hallo {name}',\n  nav: {\n    home: 'Start',\n  },\n};\n");
      const before = compareCatalogs(english, await load(file));
      expect(before.missing).toEqual(['shell.nav.search', 'shell.count']);
      const source = await import('node:fs').then((fs) => fs.readFileSync(file, 'utf8'));
      const report = stubModule(source, 'shell', [
        { path: ['nav', 'search'], text: 'Search' },
        { path: ['count'], text: 'n' },
      ]);
      writeFileSync(file, report.source);
      const after = compareCatalogs(english, await load(file));
      expect(after).toEqual({ errors: [], missing: [], required: 4 });
    });
  });
});

async function load(file: string): Promise<unknown> {
  const module = (await import(`${file}?t=${String(Math.random())}`)) as { readonly shell: unknown };
  return module.shell === undefined ? undefined : { shell: module.shell };
}
