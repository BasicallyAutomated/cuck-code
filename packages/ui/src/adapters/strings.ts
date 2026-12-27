/**
 * The kit's string adapter (A1.11; docs/w0/A0.11-plugin-host.md § 7 rule 4, § 8 H.h). The kit never imports a
 * catalog: a host wraps it in `StringsProvider` with an adapter, and a component reads its text through
 * `useT(namespace)`, a namespace chosen by the component and passed at runtime. Hosts bind it to what they have:
 *  - the app: its copy catalog (`src/copy`, `t(key)`), under each namespace's key prefix;
 *  - AutoHUB's LLM Chat (C1e.1): `next-intl`'s `useTranslations(namespace)`;
 *  - the AutoHUB plugin: `kit.useT`.
 *
 * Contract: the adapter returns the text to show, already interpolated. A key it lacks comes back as the key itself
 * (never English the kit invented), so a missing string is visible in review and in the pseudo-locale walk.
 */
import { createContext, createElement, useCallback, useContext, useEffect, type ReactNode } from 'react';
import type { CopyText } from '../strings/copy-text.ts';
import type { KitCopyKey, KitCopyParams } from '../strings/keys.generated.ts';

export type StringParams = Readonly<Record<string, string | number>>;

export interface StringsAdapter {
  /** The text for `key` in `namespace`, with `params` interpolated; the key itself when there is none. */
  t(namespace: string, key: string, params?: StringParams): string;
  /** BCP 47 tag of the active language (numbers and dates format with it). */
  readonly locale: string;
  /** Text direction of the active language. */
  readonly direction: 'ltr' | 'rtl';
}

const StringsContext = createContext<StringsAdapter | null>(null);

export interface StringsProviderProps {
  readonly adapter: StringsAdapter;
  readonly children?: ReactNode;
}

/**
 * The adapter the module-level `t` reads. Set by the nearest `StringsProvider` while it renders (idempotent: every
 * provider in a tree carries the adapter of its host) and by `installStringsAdapter` in tests. Nothing sets it
 * from a catalog: with no provider `t` throws, so the kit can never show text a host did not supply.
 */
let current: StringsAdapter | null = null;

/** Points the module-level `t` at `adapter`. Idempotent, so a provider may do it while rendering (children read `t` in
 * the same pass) and again in its effect (after a sibling provider with another adapter unmounted). */
function point(adapter: StringsAdapter): void {
  current = adapter;
}

export function StringsProvider({ adapter, children }: StringsProviderProps): ReactNode {
  point(adapter);
  useEffect(() => {
    point(adapter);
    return () => {
      if (current === adapter) current = null;
    };
  }, [adapter]);
  return createElement(StringsContext.Provider, { value: adapter }, children);
}

/** Tests and non-React entry points: install an adapter without a provider. Returns a restore function. */
export function installStringsAdapter(adapter: StringsAdapter | null): () => void {
  const previous = current;
  current = adapter;
  return () => {
    current = previous;
  };
}

/** `ns.sub.key` → namespace `ns.sub` (first two segments; one segment alone is its own) and the rest. */
function splitKey(key: string): readonly [namespace: string, rest: string] {
  const parts = key.split('.');
  if (parts.length < 3) return [parts[0] ?? key, parts.slice(1).join('.')];
  return [`${parts[0] ?? ''}.${parts[1] ?? ''}`, parts.slice(2).join('.')];
}

/** The language the page is in (numbers and dates format with it); throws outside a provider like `t`. */
export function activeLocale(): string {
  if (current === null) throw new MissingStringsProviderError('locale');
  return current.locale;
}

type ParamArgs<K extends KitCopyKey> = [KitCopyParams<K>] extends [never]
  ? []
  : [params: Readonly<Record<KitCopyParams<K>, string | number>>];

/**
 * Text for a kit key, for code that is not a hook (helpers, constants built at call time). Components prefer
 * `useT`. Resolves through the active adapter; throws `MissingStringsProviderError` when there is none.
 */
export function t<K extends KitCopyKey>(key: K, ...args: ParamArgs<K>): CopyText {
  if (current === null) throw new MissingStringsProviderError(key);
  const [namespace, rest] = splitKey(key);
  const params = args[0] as StringParams | undefined;
  return current.t(namespace, rest, params) as CopyText;
}

/** Thrown when a kit component renders outside a StringsProvider (a host wiring bug, never shown to people). */
export class MissingStringsProviderError extends Error {
  constructor(namespace: string) {
    super(`@cuckcode/ui: useT('${namespace}') rendered outside a StringsProvider`);
    this.name = 'MissingStringsProviderError';
  }
}

/** The active adapter, or throws: a component that shows text needs a host to say what it says. */
export function useStrings(namespace: string): StringsAdapter {
  const adapter = useContext(StringsContext);
  if (adapter === null) throw new MissingStringsProviderError(namespace);
  return adapter;
}

export type TranslateFn = (key: string, params?: StringParams) => string;

/** `t` bound to one namespace (stable while the adapter and namespace are). */
export function useT(namespace: string): TranslateFn {
  const adapter = useStrings(namespace);
  return useCallback((key: string, params?: StringParams) => adapter.t(namespace, key, params), [adapter, namespace]);
}

/** Hook form of `t` for components: it re-renders with the provider's adapter and returns the same function. */
export function useCopy(): typeof t {
  useContext(StringsContext);
  return t;
}
