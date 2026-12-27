/**
 * Every word the kit shows comes through the host's strings adapter (A1.11): rendered under an adapter that marks each
 * text it is asked for, no visible text, label or title is anything but a mark, so the kit carries no English of its
 * own. Without a provider the same components refuse to render rather than invent text.
 */
import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ErrorState } from '../ErrorState/ErrorState.tsx';
import { Pagination } from '../Pagination/Pagination.tsx';
import { CodeBlock } from '../CodeBlock/CodeBlock.tsx';
import { installStringsAdapter, MissingStringsProviderError, StringsProvider, type StringsAdapter } from './strings.ts';

afterEach(cleanup);

const MARK = /^⟦[^⟧]*⟧$/;
const marking: StringsAdapter = {
  locale: 'en',
  direction: 'ltr',
  t: (namespace, key, params) => `⟦${namespace}.${key}${params === undefined ? '' : JSON.stringify(params)}⟧`,
};

/** Every string the user could read or hear in a subtree: text nodes, aria-label, title, alt, placeholder. */
function shown(root: Element): string[] {
  const out: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = (node.textContent ?? '').trim();
    if (text !== '') out.push(text);
  }
  for (const element of root.querySelectorAll('*')) {
    for (const attribute of ['aria-label', 'title', 'alt', 'placeholder']) {
      const value = element.getAttribute(attribute);
      if (value !== null && value !== '') out.push(value);
    }
  }
  return out;
}

const SAMPLES: readonly (readonly [string, ReactNode])[] = [
  [
    'ErrorState',
    <ErrorState
      error={{ code: 'unavailable', message: 'x', retryable: true, requestId: 'r1' }}
      onRetry={() => undefined}
    />,
  ],
  ['Pagination', <Pagination page={2} pageCount={5} onPageChange={() => undefined} />],
  ['Pagination (compact)', <Pagination page={1} pageCount={3} variant="compact" onPageChange={() => undefined} />],
  [
    'CodeBlock',
    <CodeBlock code="const a = 1;" language="typescript">
      {'const a = 1;'}
    </CodeBlock>,
  ],
];

describe('the kit holds no English of its own', () => {
  for (const [name, element] of SAMPLES) {
    it(`${name}: every shown string is the adapter's`, () => {
      const restore = installStringsAdapter(marking);
      try {
        const { container } = render(<StringsProvider adapter={marking}>{element}</StringsProvider>);
        const strings = shown(container).filter(
          (text) => !/^[\d\s…\-–·/]+$/.test(text) && text !== 'const a = 1;' && text !== 'typescript',
        );
        expect(strings.length).toBeGreaterThan(0);
        expect(strings.filter((text) => !MARK.test(text))).toEqual([]);
      } finally {
        restore();
      }
    });
  }

  it('refuses to render a text-bearing component without a provider (a failing provider is not English)', () => {
    const restore = installStringsAdapter(null);
    try {
      expect(() =>
        render(<ErrorState error={{ code: 'unavailable', message: 'x', retryable: true, requestId: 'r1' }} />),
      ).toThrow(MissingStringsProviderError);
    } finally {
      restore();
    }
  });
});
