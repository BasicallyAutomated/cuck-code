/**
 * Shared page-state checks: a feature page (or the settings dialog) in all four states against the real
 * MockBackend run in-process (createInProcessApiClient) — the heading is present in every state — and, for
 * collection pages, "Load more" to the end and a failed "Load more" that recovers.
 *
 * Each feature owns its own test file (`tests/unit/features/<id>/page.test.tsx`) that calls these, so removing a
 * feature removes its tests with it.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentType } from 'react';
import { afterEach, describe, expect, it, type Mock } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import type { ApiErrorCode, EndpointId } from '../../../src/api/contract/index.ts';
import { FEATURE_REGISTRY, type FeatureId } from '../../../src/app/features/registry.ts';
import { COLLECTION_PAGE_SIZE } from '../../../src/app/shell/index.ts';
import { t, type CopyText } from '../../../src/copy/index.ts';
import type { GlobalState, MockScenario } from '../../../src/mocks/scenario.ts';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

/** A feature page's title is its manifest's main-route title. */
export const pageTitle = (id: FeatureId): CopyText => t(FEATURE_REGISTRY[id].routes[0].titleKey);

export interface PageCase {
  readonly name: string;
  readonly Page: ComponentType;
  readonly title: CopyText;
  readonly region: CopyText;
  readonly emptyTitle: CopyText | null;
  readonly errorTitle: CopyText;
  /** The page's h1, or the dialog title (settings is a dialog: its title is the h2). */
  readonly heading?: 'page' | 'dialog';
  /** What proves the populated (or defaults) content rendered, for pages that are not collections. */
  readonly content?: 'switch' | 'listitem' | 'tab' | 'link' | 'option' | 'row';
  /** Items the populated mock serves in total (collections only). */
  readonly total?: number;
  /** The paged list endpoint (collections only). */
  readonly endpoint?: EndpointId;
  /** Error code of the endpoint's `error` mock variant (collections only). */
  readonly errorCode?: ApiErrorCode;
}

const handles: ApiClientHandle[] = [];

function renderPage(Page: ComponentType, scenario: MockScenario): void {
  const apiHandle = createInProcessApiClient({ scenario, seed: 1, deltaSink: () => undefined, latencyScale: 0 });
  handles.push(apiHandle);
  const services = createTestServices({ api: apiHandle.client, apiHandle });
  render(
    <TestProviders services={services}>
      <Page />
    </TestProviders>,
  );
}

/** Unmounts and disposes the in-process clients after each test (call inside a describe). */
function cleanupAfterEach(): void {
  afterEach(() => {
    cleanup();
    for (const handle of handles.splice(0)) handle.dispose();
  });
}

const global = (state: GlobalState): MockScenario => ({ global: state, endpoints: {} });

/** The page in loading, error, empty and populated: the heading in every state, and the state's own UI. */
export function describePageStates({
  name,
  Page,
  title,
  region,
  emptyTitle,
  errorTitle,
  total,
  heading: kind,
  content,
}: PageCase): void {
  describe(`${name} page`, () => {
    cleanupAfterEach();
    const heading = () =>
      kind === 'dialog'
        ? screen.getByRole('dialog', { name: title })
        : screen.getByRole('heading', { level: 1, name: title });

    it('names its data region apart from the page (the page scroller is already a region named by the title)', () => {
      expect(
        region,
        `${name}: the StateView region label equals the page title, so two regions share one name; ` +
          'give the region its own copy key (`<id>.regionLabel`, e.g. "Task list")',
      ).not.toBe(title);
    });

    it('loading: heading, and a busy named region', async () => {
      renderPage(Page, global('loading'));
      expect(heading()).toBeInTheDocument();
      expect(await screen.findByRole('region', { name: region })).toHaveAttribute('aria-busy', 'true');
    });

    it('error: heading, and the error state with retry', async () => {
      renderPage(Page, global('error'));
      // Scoped to the section: the UI library's assertive live region is an (empty) alert too.
      const view = await screen.findByRole('region', { name: region });
      const alert = await within(view).findByRole('alert');
      expect(alert).toHaveTextContent(errorTitle);
      expect(within(alert).getByRole('button', { name: t('errors.retry') })).toBeInTheDocument();
      expect(heading()).toBeInTheDocument();
    });

    it('empty: heading, and the empty state (or the defaults)', async () => {
      renderPage(Page, global('empty'));
      const view = await screen.findByRole('region', { name: region });
      await waitFor(() => {
        expect(view).toHaveAttribute('aria-busy', 'false');
      });
      if (emptyTitle === null) {
        expect(within(view).getAllByRole('switch').length).toBeGreaterThan(0);
      } else {
        expect(within(view).getByText(emptyTitle)).toBeInTheDocument();
        expect(within(view).queryByRole('listitem')).not.toBeInTheDocument();
      }
      expect(heading()).toBeInTheDocument();
    });

    it('populated: heading and content', async () => {
      renderPage(Page, global('populated'));
      const view = await screen.findByRole('region', { name: region });
      await waitFor(() => {
        expect(view).toHaveAttribute('aria-busy', 'false');
      });
      if (total === undefined) {
        // Found, not got: content may come from a second request the populated page makes (a list under its frame).
        expect((await within(view).findAllByRole(content ?? 'switch')).length).toBeGreaterThan(0);
      } else {
        expect(within(view).getAllByRole('listitem')).toHaveLength(Math.min(total, COLLECTION_PAGE_SIZE));
      }
      expect(heading()).toBeInTheDocument();
    });
  });
}

/**
 * A collection page (CollectionPage): "Load more" to the end, announced per page with focus kept in the footer,
 * and — when the mock spans more than one page — a failed "Load more" that recovers. `announce` is the caller's
 * mocked `useAnnounce` (the caller hoists `vi.mock` of packages/ui/src/index.ts; see the library page test).
 */
export function describeCollectionPaging(
  { name, Page, region, total, endpoint, errorCode }: PageCase,
  announce: Mock,
): void {
  describe(`${name} load more`, () => {
    cleanupAfterEach();
    afterEach(() => {
      announce.mockClear();
    });
    it('pages with "Load more" to the end, announcing each page and keeping focus in the footer', async () => {
      const user = userEvent.setup();
      renderPage(Page, global('populated'));
      const view = await screen.findByRole('region', { name: region });
      let shown = Math.min(total ?? 0, COLLECTION_PAGE_SIZE);
      await waitFor(() => {
        expect(within(view).getAllByRole('listitem')).toHaveLength(shown);
      });

      for (;;) {
        const more = within(view).queryByRole('button', { name: t('shell.collection.loadMore') });
        if (!more) break;
        await user.click(more);
        await waitFor(() => {
          expect(within(view).getAllByRole('listitem').length).toBeGreaterThan(shown);
        });
        shown = within(view).getAllByRole('listitem').length;
        await waitFor(() => {
          expect(announce).toHaveBeenCalledTimes(Math.ceil(shown / COLLECTION_PAGE_SIZE) - 1);
        });
      }
      expect(within(view).getByText(t('shell.collection.end'))).toBeInTheDocument();
      // Walking the cursor neither drops nor repeats items.
      expect(shown).toBe(total);
      if (shown > COLLECTION_PAGE_SIZE) {
        // The button the user pressed is gone; focus moved to the end marker instead of <body>.
        expect(document.body).not.toHaveFocus();
      }
    });
  });

  // A collection mock spanning more than one page has a "Load more" that can fail.
  if (endpoint === undefined || (total ?? 0) <= COLLECTION_PAGE_SIZE) return;
  describe(`${name} load more failure`, () => {
    cleanupAfterEach();
    afterEach(() => {
      announce.mockClear();
    });
    it('shows the titled footer error with Retry, moves focus to Retry, and recovers', async () => {
      const user = userEvent.setup();
      // The 2nd page fetched fails once; the retry (3rd fetch) succeeds. The test client never auto-retries.
      renderPage(Page, { global: 'populated', endpoints: { [endpoint]: { variant: 'error', page: 2 } } });
      const view = await screen.findByRole('region', { name: region });
      await waitFor(() => {
        expect(within(view).getAllByRole('listitem')).toHaveLength(COLLECTION_PAGE_SIZE);
      });

      await user.click(within(view).getByRole('button', { name: t('shell.collection.loadMore') }));
      const footer = await within(view).findByRole('group', { name: t('shell.collection.loadMoreFailed') });
      expect(footer).toHaveTextContent(t('shell.collection.loadMoreFailed'));
      expect(within(footer).getByRole('alert')).toHaveTextContent(t(`errors.code.${errorCode ?? 'server'}`));
      const retry = within(footer).getByRole('button', { name: t('errors.retry') });
      // The pressed "Load more" is gone; focus followed to Retry instead of falling to <body>.
      await waitFor(() => {
        expect(retry).toHaveFocus();
      });
      expect(within(view).getAllByRole('listitem')).toHaveLength(COLLECTION_PAGE_SIZE);
      expect(announce).not.toHaveBeenCalled();

      await user.click(retry);
      await waitFor(() => {
        expect(within(view).getAllByRole('listitem').length).toBeGreaterThan(COLLECTION_PAGE_SIZE);
      });
      expect(within(view).queryByRole('group', { name: t('shell.collection.loadMoreFailed') })).not.toBeInTheDocument();
      expect(document.body).not.toHaveFocus();
    });
  });
}
