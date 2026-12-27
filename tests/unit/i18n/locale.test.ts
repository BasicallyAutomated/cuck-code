/**
 * Languages: which one a page load picks (stored choice, system languages, source), the per-key fallback to
 * English, and that every shipped catalog matches English (keys and `{parameters}`; a complete one misses none).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { LOCALES, type LocaleDefinition } from '../../../config/locales.ts';
import { compareCatalogs } from '../../../scripts/check-locales.ts';
import { ar } from '../../../src/copy/ar/index.ts';
import { de } from '../../../src/copy/de/index.ts';
import { es } from '../../../src/copy/es/index.ts';
import { pt } from '../../../src/copy/pt/index.ts';
import { en } from '../../../src/copy/en/index.ts';
import { __setCatalogForTests, t } from '../../../src/copy/index.ts';
import { availableLocales, matchLocale, resolveLocale } from '../../../src/copy/locale.ts';

const ALL: readonly LocaleDefinition[] = LOCALES;
let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

describe('which language a page load shows', () => {
  const base = { available: ALL, sourceTag: 'en-GB' } as const;

  it('a valid stored choice wins over the system languages', () => {
    expect(resolveLocale({ ...base, preference: 'de', languages: ['en-US'] })).toEqual({
      id: 'de',
      tag: 'de-DE',
      dir: 'ltr',
    });
  });

  it('`system` (or a choice no longer offered) follows the first system language the app ships', () => {
    expect(resolveLocale({ ...base, preference: 'system', languages: ['fr-FR', 'de-AT', 'en'] }).id).toBe('de');
    expect(resolveLocale({ ...base, preference: 'xx', languages: ['ar-EG'] })).toEqual({
      id: 'ar',
      tag: 'ar',
      dir: 'rtl',
    });
  });

  it('nothing matches: the source language, with the brand’s tag', () => {
    expect(resolveLocale({ ...base, preference: null, languages: ['fr-FR'] })).toEqual({
      id: 'en',
      tag: 'en-GB',
      dir: 'ltr',
    });
  });

  it('dev-only languages are offered on dev surfaces only', () => {
    expect(availableLocales(false).map((locale) => locale.id)).not.toContain('ar');
    expect(availableLocales(true).map((locale) => locale.id)).toContain('ar');
    expect(matchLocale(['ar'], availableLocales(false))).toBeUndefined();
  });
});

describe('catalogs', () => {
  it('a key the active catalog lacks shows in English', () => {
    restore = __setCatalogForTests({ shell: { primaryNav: 'Primär' } });
    expect(t('shell.primaryNav')).toBe('Primär');
    expect(t('shell.skipToContent')).toBe(en.shell.skipToContent);
  });

  it('German matches English’s keys and parameters, and has every key while it is `complete`', () => {
    const { errors, missing } = compareCatalogs(en, de);
    expect(errors).toEqual([]);
    const german: LocaleDefinition | undefined = LOCALES.find((locale) => locale.id === 'de');
    const complete = german?.status === 'complete';
    expect(complete ? missing : []).toEqual([]);
  });

  it('Spanish and Portuguese (A1.16) are complete in the standard style: every key, the same parameters', () => {
    for (const [id, catalog] of [
      ['es', es],
      ['pt', pt],
    ] as const) {
      const definition = LOCALES.find((locale) => locale.id === id);
      expect(definition?.status, id).toBe('complete');
      const { errors, missing } = compareCatalogs(en, catalog, undefined, definition?.styles);
      expect(errors, id).toEqual([]);
      expect(missing, id).toEqual([]);
    }
  });

  it('negative control: a dropped key and a dropped {parameter} are caught', () => {
    const dropped = {
      ...es,
      states: { loading: es.states.loading, loadingSection: 'Cargando', empty: es.states.empty },
    };
    const result = compareCatalogs(en, dropped, undefined, ['standard']);
    expect(result.errors.some((error) => error.startsWith('states.loadingSection'))).toBe(true);
    const { states: _states, ...withoutStates } = es;
    expect(compareCatalogs(en, withoutStates, undefined, ['standard']).missing).toContain('states.loading');
  });

  it('a language without cuck wording is not asked for it, a language with it is', () => {
    const only = { commands: { app: { exit: { title: { standard: 'Salir' } } } } };
    const small = { commands: { app: en.commands.app } };
    expect(compareCatalogs(small, only, ['gallery'], ['standard']).missing).not.toContain(
      'commands.app.exit.title.cuck',
    );
    expect(compareCatalogs(small, only, ['gallery'], ['cuck', 'standard']).missing).toContain(
      'commands.app.exit.title.cuck',
    );
  });

  it('Arabic (partial) has no key or parameter English lacks', () => {
    expect(compareCatalogs(en, ar).errors).toEqual([]);
  });
});
