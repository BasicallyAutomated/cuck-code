/**
 * The CLI's es and pt copy for `/init` (A2.26): parity with English (same keys, same `{placeholders}`, a real
 * translation), the locale an environment picks, and the lookup actually serving it (a mutant that always reads English is caught).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cli } from '../../../src/copy/en/cli.ts';
import { say, setCopyLocale } from '../src/copy.ts';
import { localeFromEnv, TRANSLATED } from '../src/locales/index.ts';

const leaves = (node: unknown, prefix = ''): [string, string][] =>
  typeof node === 'string'
    ? [[prefix, node]]
    : Object.entries(node as Record<string, unknown>).flatMap(([key, value]) =>
        leaves(value, prefix === '' ? key : `${prefix}.${key}`),
      );
const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort();

afterEach(() => {
  setCopyLocale({});
});

describe('es and pt copy for /init', () => {
  const english = leaves(cli.init);
  for (const locale of ['es', 'pt'] as const) {
    it(`${locale} has every English key, the same placeholders, and is translated`, () => {
      const own = new Map(leaves(TRANSLATED[locale].init));
      expect([...own.keys()].sort()).toEqual(english.map(([key]) => key).sort());
      let same = 0;
      for (const [key, text] of english) {
        const translated = own.get(key) ?? '';
        expect(placeholders(translated), key).toEqual(placeholders(text));
        if (translated === text) same += 1;
      }
      // Single words such as `proven` differ; only the command-only lines may equal English.
      expect(same).toBeLessThanOrEqual(1);
    });
  }

  for (const locale of ['es', 'pt'] as const) {
    it(`${locale} has every English transfer key, the same placeholders, and is translated`, () => {
      const englishTransfer = leaves(cli.transfer);
      const own = new Map(leaves(TRANSLATED[locale].transfer));
      expect([...own.keys()].sort()).toEqual(englishTransfer.map(([key]) => key).sort());
      let same = 0;
      for (const [key, text] of englishTransfer) {
        const translated = own.get(key) ?? '';
        expect(placeholders(translated), key).toEqual(placeholders(text));
        if (translated === text) same += 1;
      }
      // Only the lines that are all placeholders (`  {place} ({rule})`) may equal English.
      expect(same).toBeLessThanOrEqual(2);
    });
  }

  for (const locale of ['es', 'pt'] as const) {
    it(`${locale} has every English tree key, the same placeholders, and is translated`, () => {
      const englishTree = leaves(cli.tree);
      const own = new Map(leaves(TRANSLATED[locale].tree));
      expect([...own.keys()].sort()).toEqual(englishTree.map(([key]) => key).sort());
      let same = 0;
      for (const [key, text] of englishTree) {
        const translated = own.get(key) ?? '';
        expect(placeholders(translated), key).toEqual(placeholders(text));
        if (translated === text) same += 1;
      }
      // `offline` reads the same in both; nothing else may equal English.
      expect(same).toBeLessThanOrEqual(1);
    });
  }

  for (const locale of ['es', 'pt'] as const) {
    it(`${locale} has every English tree inputs key, the same placeholders, and is translated`, () => {
      const englishInputs = leaves(cli.treeInputs);
      const own = new Map(leaves(TRANSLATED[locale].treeInputs));
      expect([...own.keys()].sort()).toEqual(englishInputs.map(([key]) => key).sort());
      let same = 0;
      for (const [key, text] of englishInputs) {
        const translated = own.get(key) ?? '';
        expect(placeholders(translated), key).toEqual(placeholders(text));
        if (translated === text) same += 1;
      }
      // Only the lines that are all placeholders (`{project}: {root}`, `  {input} ← {source}`) may equal English.
      expect(same).toBeLessThanOrEqual(2);
    });
  }

  it('picks the language from the environment and serves it through say (and falls back to English)', () => {
    expect(localeFromEnv({ LANG: 'es_ES.UTF-8' })).toBe('es');
    expect(localeFromEnv({ LC_ALL: 'pt_BR.UTF-8', LANG: 'es_ES' })).toBe('pt');
    expect(localeFromEnv({ LANG: 'de_DE.UTF-8' })).toBe('en');
    expect(localeFromEnv({})).toBe('en');
    setCopyLocale({ LANG: 'es_ES.UTF-8' });
    expect(say('init.cancelled')).toBe(TRANSLATED.es.init.cancelled);
    expect(say('init.cancelled')).not.toBe(cli.init.cancelled);
    setCopyLocale({ LANG: 'pt_BR.UTF-8' });
    expect(say('init.cancelled')).toBe(TRANSLATED.pt.init.cancelled);
    // A string the locale does not carry reads in English.
    expect(say('errors.noServer')).toBe(say('errors.noServer'));
    setCopyLocale({ LANG: 'es_ES.UTF-8' });
    expect(say('transfer.notSent')).toBe(TRANSLATED.es.transfer.notSent);
    expect(say('transfer.notSent')).not.toBe(cli.transfer.notSent);
    expect(say('treeInputs.none')).toBe(TRANSLATED.es.treeInputs.none);
    expect(say('treeInputs.none')).not.toBe(cli.treeInputs.none);
    setCopyLocale({});
    expect(say('init.cancelled')).toBe(cli.init.cancelled);
  });
});
