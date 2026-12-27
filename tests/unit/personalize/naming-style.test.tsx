/**
 * A1.14: the per-person naming style in the app (src/app/personalize/naming-style.ts and NamingStyleSetting.tsx).
 * The choice is part of the personalisation record (device + account), `default` follows the brand pack, the
 * language rule still wins, and a styled text (the stop command's title, a core catalog's) and the setting's preview
 * change with it. Negative
 * controls: a record that drops the choice, and a brand that sets standard.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { brand } from '#brand';
import { validateBrand } from '../../../brand/brand.schema.ts';
import { DEFAULT_PERSONALIZATION, normalizePersonalization } from '../../../config/personalize.ts';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { NamingStyleSetting } from '../../../src/app/personalize/NamingStyleSetting.tsx';
import {
  BRAND_NAMING_STYLE,
  languageStyles,
  namingStyleOf,
  useStyledCopy,
} from '../../../src/app/personalize/naming-style.ts';
import { en } from '../../../src/copy/en/index.ts';
import { es } from '../../../src/copy/es/index.ts';
import { createFakePlatform, createMemoryStorage, createTestServices, TestProviders } from '../shell/harness.tsx';

afterEach(cleanup);

describe('the brand pack names the default style', () => {
  it('this brand defaults to cuck, and the app reads it', () => {
    expect(brand.personalization.namingStyle).toBe('cuck');
    expect(BRAND_NAMING_STYLE).toBe('cuck');
  });

  it('the schema accepts cuck and standard and refuses anything else', () => {
    const at = (namingStyle: unknown) =>
      validateBrand({ ...brand, personalization: { ...brand.personalization, namingStyle } } as typeof brand);
    expect(at('standard').errors).toEqual([]);
    expect(at('cuck').errors).toEqual([]);
    expect(at('loud').errors.join(' ')).toContain('personalization.namingStyle');
  });
});

describe('the stored choice', () => {
  it('a new person follows the brand (`default`); a stored pick survives normalising; junk is dropped', () => {
    expect(DEFAULT_PERSONALIZATION.namingStyle).toBe('default');
    expect(normalizePersonalization({ namingStyle: 'standard' }, ['default']).namingStyle).toBe('standard');
    expect(normalizePersonalization({ namingStyle: 'cuck' }, ['default']).namingStyle).toBe('cuck');
    expect(normalizePersonalization({ namingStyle: 'loud' }, ['default']).namingStyle).toBe('default');
  });

  it('resolves: the pick, else the brand, then the language', () => {
    expect(namingStyleOf('default', ['cuck', 'standard'], 'cuck')).toBe('cuck');
    expect(namingStyleOf('default', ['cuck', 'standard'], 'standard')).toBe('standard');
    expect(namingStyleOf('cuck', ['cuck', 'standard'], 'standard')).toBe('cuck');
    expect(namingStyleOf('standard', ['cuck', 'standard'], 'cuck')).toBe('standard');
    expect(namingStyleOf('cuck', ['standard'], 'cuck')).toBe('standard');
    // Negative control: a brand that ships standard changes what `default` means, and only that.
    expect(namingStyleOf('default', ['cuck', 'standard'], 'standard')).not.toBe(
      namingStyleOf('default', ['cuck', 'standard'], 'cuck'),
    );
  });

  it('English offers both styles; Spanish and Portuguese standard only', () => {
    expect(languageStyles('en')).toEqual(['cuck', 'standard']);
    expect(languageStyles('es')).toEqual(['standard']);
    expect(languageStyles('pt')).toEqual(['standard']);
    expect(languageStyles('nope')).toEqual(['standard']);
  });

  it('the stop command’s title is a styled text: both in English, standard in Spanish', () => {
    expect(en.commands.run.stop.title).toEqual({ cuck: 'Safeword', standard: 'Stop everything' });
    expect(Object.keys(es.commands.run.stop.title)).toEqual(['standard']);
  });
});

function Placeholder() {
  const ts = useStyledCopy();
  return <p data-testid="placeholder">{ts('commands.run.stop.title')}</p>;
}

function renderWith(stored?: Record<string, unknown>) {
  const storage = createMemoryStorage(
    stored === undefined ? {} : { [STORAGE_KEYS.personalize]: JSON.stringify(stored) },
  );
  const services = createTestServices({ platform: createFakePlatform({}, storage) });
  render(
    <TestProviders services={services}>
      <NamingStyleSetting />
      <Placeholder />
    </TestProviders>,
  );
  return { storage };
}

describe('Settings › Appearance › Naming style', () => {
  it('a new person sees the brand default (cuck) selected, and its words', () => {
    renderWith();
    expect(screen.getByRole('button', { name: 'Cuck' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('You’ll see the Bull, the Boys and Safeword.')).toBeTruthy();
    expect(screen.getByTestId('placeholder').textContent).toBe('Safeword');
  });

  it('choosing Standard changes the words at once and stores the pick on the device', () => {
    const { storage } = renderWith();
    fireEvent.click(screen.getByRole('button', { name: 'Standard' }));
    expect(screen.getByText('You’ll see the agent, subagents and Stop everything.')).toBeTruthy();
    expect(screen.getByTestId('placeholder').textContent).toBe('Stop everything');
    const saved = JSON.parse(storage.get(STORAGE_KEYS.personalize) ?? '{}') as Record<string, unknown>;
    expect(saved['namingStyle']).toBe('standard');
  });

  it('a stored standard pick is what renders on the next start', () => {
    renderWith({ ...DEFAULT_PERSONALIZATION, namingStyle: 'standard' });
    expect(screen.getByRole('button', { name: 'Standard' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('placeholder').textContent).toBe('Stop everything');
  });
});
