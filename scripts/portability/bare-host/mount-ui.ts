/**
 * What the bare host renders from `@cuckcode/ui`: a host's whole wiring (a strings adapter, no router, no brand) and a
 * few components that read text, links and tokens. It imports only the package, through the host's `portability:package`.
 * Throws when anything the kit needs from its host is missing, which the check reports as a `mount` finding.
 */
import { createElement, type ComponentType } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import * as kit from 'portability:package';

/** The few exports this mount uses; the package is typed as a bag of unknowns because the check resolves it at build time. */
interface Kit {
  readonly Button: ComponentType<Record<string, unknown>>;
  readonly ErrorState: ComponentType<Record<string, unknown>>;
  readonly Link: ComponentType<Record<string, unknown>>;
  readonly Pagination: ComponentType<Record<string, unknown>>;
  readonly StringsProvider: ComponentType<Record<string, unknown>>;
  readonly UiProvider: ComponentType<Record<string, unknown>>;
}
const { Button, ErrorState, Link, Pagination, StringsProvider, UiProvider } = kit as unknown as Kit;

const adapter = {
  locale: 'en',
  direction: 'ltr',
  t: (namespace: string, key: string) => `${namespace}.${key}`,
} as const;

export default function mount(root: HTMLElement): void {
  const tree = createElement(
    StringsProvider,
    { adapter },
    createElement(
      UiProvider,
      {},
      createElement(Button, { onClick: () => undefined }, 'Go'),
      createElement(Link, { to: '/somewhere' }, 'Somewhere'),
      createElement(Pagination, { page: 1, pageCount: 3, onPageChange: () => undefined }),
      createElement(ErrorState, { error: { code: 'unavailable', message: 'x', retryable: true, requestId: 'r' } }),
    ),
  );
  flushSync(() => {
    createRoot(root).render(tree);
  });
  if (root.querySelector('a[href="/somewhere"]') === null)
    throw new Error('the kit rendered no plain link without a router');
}
