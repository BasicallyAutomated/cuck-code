/**
 * Resolved theme tokens for the parts of the kit that cannot use CSS (CodeMirror and xterm themes, canvas charts;
 * A0.11 § 7 rule 5). A host either provides the values (`ThemeTokensProvider`, e.g. AutoHUB mapping its own theme)
 * or lets `useThemeTokens()` read the `--cc-*` custom properties off the document, re-reading whenever the scheme
 * can have changed (`watchColorScheme`: `data-theme` on <html>, the OS preference).
 */
import { createContext, createElement, useContext, useSyncExternalStore, type ReactNode } from 'react';
import { readTokenValue, watchColorScheme } from '../lib/resolved-tokens.ts';
import { CC_TOKENS, type ThemeTokens } from '../theme/tokens.ts';

/** Every `--cc-*` token's computed value on `element` ('' where the host defines none). */
export function readThemeTokens(element: Element = document.documentElement): ThemeTokens {
  const out: Record<string, string> = {};
  for (const name of CC_TOKENS) out[name] = readTokenValue(element, name);
  return out as ThemeTokens;
}

const ThemeTokensContext = createContext<ThemeTokens | null>(null);

export interface ThemeTokensProviderProps {
  readonly tokens: ThemeTokens;
  readonly children?: ReactNode;
}

/** A host's own resolved values win over what the document says. */
export function ThemeTokensProvider({ tokens, children }: ThemeTokensProviderProps): ReactNode {
  return createElement(ThemeTokensContext.Provider, { value: tokens }, children);
}

/** The document's tokens as last read; re-read whenever the scheme can have changed. */
let cached: ThemeTokens | null = null;
const snapshot = (): ThemeTokens => (cached ??= readThemeTokens());
const subscribe = (onChange: () => void): (() => void) =>
  watchColorScheme(() => {
    cached = readThemeTokens();
    onChange();
  });

/** The provided tokens, else the document's, kept current across theme switches. */
export function useThemeTokens(): ThemeTokens {
  const provided = useContext(ThemeTokensContext);
  const read = useSyncExternalStore(subscribe, snapshot, snapshot);
  return provided ?? read;
}
