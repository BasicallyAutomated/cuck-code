import { render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { CC_TOKENS, type ThemeTokens } from '../theme/tokens.ts';
import { MissingStringsProviderError, StringsProvider, useT, type StringsAdapter } from './strings.ts';
import { readThemeTokens, ThemeTokensProvider, useThemeTokens } from './tokens.ts';

const adapter: StringsAdapter = {
  locale: 'en',
  direction: 'ltr',
  t: (namespace, key, params) => `${namespace}:${key}${params === undefined ? '' : JSON.stringify(params)}`,
};

function Label({ k }: { readonly k: string }): ReactNode {
  const t = useT('chat');
  return t(k, { n: 2 });
}

describe('StringsProvider / useT', () => {
  it('resolves through the host adapter, under the namespace the component names', () => {
    render(
      <StringsProvider adapter={adapter}>
        <Label k="send" />
      </StringsProvider>,
    );
    expect(screen.getByText('chat:send{"n":2}')).toBeInTheDocument();
  });

  it('refuses to render without a provider instead of inventing text', () => {
    expect(() => renderHook(() => useT('chat'))).toThrow(MissingStringsProviderError);
  });
});

describe('theme tokens', () => {
  it('reads every --cc- token off the document', () => {
    document.documentElement.style.setProperty('--cc-color-bg', '#101010');
    try {
      const tokens = readThemeTokens();
      expect(Object.keys(tokens)).toEqual([...CC_TOKENS]);
      expect(tokens['--cc-color-bg']).toBe('#101010');
    } finally {
      document.documentElement.style.removeProperty('--cc-color-bg');
    }
  });

  it("prefers a host's provided values", () => {
    const provided = Object.fromEntries(CC_TOKENS.map((name) => [name, 'host'])) as ThemeTokens;
    const { result } = renderHook(() => useThemeTokens(), {
      wrapper: ({ children }) => <ThemeTokensProvider tokens={provided}>{children}</ThemeTokensProvider>,
    });
    expect(result.current['--cc-color-bg']).toBe('host');
  });
});
