/**
 * Tuning-panel state: the adjustments, whether the panel is open and the variant name, remembered for the tab in
 * sessionStorage (versioned, validated, never throwing), and the tuned brand applied to the page as an adopted
 * stylesheet for as long as the panel's page is mounted.
 */
import { brand } from '#brand';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BrandConfig } from '../../../../brand/types.ts';
import { SESSION_STORAGE_KEYS } from '../../../../config/storage-keys.ts';
import { readVersioned, safeSessionStorage, writeVersioned } from '../../../lib/storage.ts';
import { publishTunedBrand } from '../active-brand.ts';
import { isNeutral, NEUTRAL_TUNE, readTuneState, tunedBrand, tunedTokensCss, type TuneState } from './tuning.ts';

const STORE_VERSION = 1;
const DEFAULT_NAME = 'my-variant';

interface Stored {
  readonly open: boolean;
  readonly name: string;
  readonly state: TuneState;
}

const FALLBACK: Stored = { open: true, name: DEFAULT_NAME, state: NEUTRAL_TUNE };

function readStored(): Stored {
  const data = readVersioned<unknown>(SESSION_STORAGE_KEYS.galleryTune, {
    version: STORE_VERSION,
    validate: (value): value is unknown => typeof value === 'object' && value !== null,
    fallback: undefined,
    storage: safeSessionStorage,
  });
  if (typeof data !== 'object' || data === null) return FALLBACK;
  const record = data as Readonly<Record<string, unknown>>;
  return {
    open: typeof record['open'] === 'boolean' ? record['open'] : FALLBACK.open,
    name: typeof record['name'] === 'string' ? record['name'] : FALLBACK.name,
    state: readTuneState(record['state']) ?? NEUTRAL_TUNE,
  };
}

/**
 * Repaints the page with `css` (the tuned token stylesheet) while it is non-null. An adopted stylesheet rather than
 * a `<style>` element: the CSP (`style-src 'self'`) allows constructed sheets, and removing it restores the build.
 */
function useAdoptedStylesheet(css: string | null): void {
  const sheet = useRef<CSSStyleSheet | null>(null);
  useLayoutEffect(() => {
    if (css === null) return undefined;
    sheet.current ??= new CSSStyleSheet();
    const current = sheet.current;
    current.replaceSync(css);
    if (!document.adoptedStyleSheets.includes(current)) {
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, current];
    }
    return () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((adopted) => adopted !== current);
    };
  }, [css]);
}

export interface Tune {
  readonly base: BrandConfig;
  readonly tuned: BrandConfig;
  readonly state: TuneState;
  readonly neutral: boolean;
  readonly update: (change: (state: TuneState) => TuneState) => void;
  readonly reset: () => void;
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
  readonly name: string;
  readonly setName: (name: string) => void;
}

export function useTune(): Tune {
  const [stored, setStored] = useState<Stored>(readStored);
  const base = brand as BrandConfig;
  const tuned = useMemo(() => tunedBrand(base, stored.state), [base, stored.state]);
  const neutral = useMemo(() => isNeutral(base, stored.state), [base, stored.state]);
  const css = useMemo(() => (neutral ? null : tunedTokensCss(tuned)), [neutral, tuned]);
  useAdoptedStylesheet(css);
  // The Brand sections show what the page is painted with: the tuned brand while it differs, else the built one.
  useLayoutEffect(() => {
    publishTunedBrand(neutral ? null : tuned);
    return () => {
      publishTunedBrand(null);
    };
  }, [neutral, tuned]);

  useEffect(() => {
    writeVersioned(SESSION_STORAGE_KEYS.galleryTune, STORE_VERSION, stored, safeSessionStorage);
  }, [stored]);

  const update = useCallback((change: (state: TuneState) => TuneState) => {
    setStored((previous) => ({ ...previous, state: change(previous.state) }));
  }, []);
  const reset = useCallback(() => {
    setStored((previous) => ({ ...previous, state: NEUTRAL_TUNE }));
  }, []);
  const setOpen = useCallback((open: boolean) => {
    setStored((previous) => ({ ...previous, open }));
  }, []);
  const setName = useCallback((name: string) => {
    setStored((previous) => ({ ...previous, name }));
  }, []);

  return {
    base,
    tuned,
    state: stored.state,
    neutral,
    update,
    reset,
    open: stored.open,
    setOpen,
    name: stored.name,
    setName,
  };
}
