/**
 * Shared e2e matrices a feature's own spec runs for its page (`tests/e2e/shell/<id>.spec.ts`, deleted with the
 * feature): the route × {loading, empty, error, populated} × {light, dark} states check, and keyboard paging for
 * collection pages. Each skips itself when the feature is disabled in config/features.ts.
 */
import type { PageRouteId } from '../../../src/app/route-paths.ts';
import type { MockScenario } from '../../../src/mocks/scenario.ts';
import { expect, test } from '../fixtures.ts';
import {
  computedColor,
  en,
  expectedShellColors,
  featureEnabled,
  reapplyScheme,
  SCHEMES,
  shellColors,
  STATES,
} from './support.ts';

/** What one feature page shows in each state (text comes from the copy modules, never retyped). */
export interface RouteStates {
  readonly id: PageRouteId;
  /** The page's h1 (its route title, `en.shell.routes[id]`). */
  readonly title: string;
  /** Accessible name of the page's server-backed StateView region. */
  readonly region: string;
  /** Text proving the empty state rendered. */
  readonly emptyText: string;
  readonly errorTitle: string;
  /** What the populated region holds: cards and feed items (listitems), view tabs, links (a name per row), options (a listbox's rows) or table rows. */
  readonly populatedRole: 'listitem' | 'tab' | 'link' | 'option' | 'row';
  /** Query params for the page (a section of a page with several, e.g. the Lab's `?view=traces`). */
  readonly params?: Readonly<Record<string, string>>;
  /** Endpoints pinned in every state (one the page needs before its region, e.g. the membership a gate reads). */
  readonly endpoints?: MockScenario['endpoints'];
}

/**
 * The page in all four states × both schemes, in every project (desktop → expanded layout, Pixel → compact): the
 * h1 renders in all four, the region shows the state, axe finds nothing, and every button/svg is a UI-library
 * component (data-ui).
 */
export function describeRouteStates(route: RouteStates): void {
  test.describe(`${route.id} page states`, () => {
    test.skip(!featureEnabled(route.id), `the ${route.id} feature is disabled in config/features.ts`);

    // The OS scheme comes from the context option, re-asserted after each navigation (see reapplyScheme).
    for (const scheme of SCHEMES) {
      test.describe(`${scheme} scheme`, () => {
        test.use({ colorScheme: scheme });

        for (const state of STATES) {
          test(`${route.id} · ${state}`, async ({ page, scenario, a11y, dataUi }) => {
            await scenario.goto(route.id, { global: state, endpoints: route.endpoints ?? {} }, route.params);
            await reapplyScheme(page, scheme);

            const heading = page.getByRole('heading', { level: 1 });
            await expect(heading).toHaveText(route.title);
            await expect(page.locator('h1')).toHaveCount(1);

            // Exact: a page may hold other regions whose names contain this one (the code page's "Scratch projects").
            const region = page.getByRole('region', { name: route.region, exact: true });
            await expect(region).toHaveAttribute('aria-busy', state === 'loading' ? 'true' : 'false');
            if (state === 'error') {
              await expect(region.getByRole('alert')).toContainText(route.errorTitle);
              await expect(region.getByRole('button', { name: en.errors.retry })).toBeVisible();
            } else if (state === 'empty') {
              await expect(region.getByText(route.emptyText)).toBeVisible();
              await expect(region.getByRole(route.populatedRole)).toHaveCount(0);
            } else if (state !== 'loading') {
              await expect(region.getByRole(route.populatedRole).first()).toBeVisible();
            }

            // System preference: no data-theme, and the shell paints the OS scheme's page colour and sky.
            await expect(page.locator('html')).not.toHaveAttribute('data-theme');
            expect(await shellColors(page)).toEqual(await expectedShellColors(page, scheme));

            await a11y.expectNoViolations();
            await dataUi.expectAllStamped();
          });
        }
      });
    }
  });
}

/** A collection page (CollectionPage): its h1 and the accessible name of its list region. */
export interface CollectionRoute {
  readonly id: PageRouteId;
  readonly title: string;
  readonly region: string;
}

/**
 * Keyboard paging to the end of a collection. Focus follows the footer — from the last "Load more" onto the
 * end-of-list marker — and that programmatic focus target shows the brand focus ring, never the browser's default
 * outline.
 */
export function describeCollectionPaging(route: CollectionRoute): void {
  test.describe(`${route.id} collection paging`, () => {
    test.skip(!featureEnabled(route.id), `the ${route.id} feature is disabled in config/features.ts`);

    test('paging to the end by keyboard lands on the end marker, drawn with the brand focus ring', async ({
      page,
      scenario,
    }) => {
      await scenario.goto(route.id, 'populated');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(route.title);
      const loadMore = page.getByRole('button', { name: en.shell.collection.loadMore });
      const end = page.locator('[data-focus-target]').filter({ hasText: en.shell.collection.end });
      const items = page.getByRole('region', { name: route.region }).getByRole('listitem');
      await expect(items.first()).toBeVisible();
      await loadMore.focus();
      // Keyboard only from here: Enter until the list is exhausted (bounded so a stuck footer fails, not hangs).
      for (let presses = 0; presses < 10 && (await end.count()) === 0; presses++) {
        await expect(loadMore).toBeFocused();
        const before = await items.count();
        await page.keyboard.press('Enter');
        // Settled: the next page arrived, and the footer shows an idle "Load more" again or the end marker.
        await expect.poll(() => items.count()).toBeGreaterThan(before);
        await expect(end.or(loadMore.and(page.locator(':not([aria-busy])')))).toBeVisible();
      }
      await expect(end).toBeFocused();
      const ring = await computedColor(page, 'var(--focus-ring-color)');
      const outline = await end.evaluate((element) => {
        const style = getComputedStyle(element);
        return { visible: element.matches(':focus-visible'), style: style.outlineStyle, color: style.outlineColor };
      });
      expect(outline).toEqual({ visible: true, style: 'solid', color: ring });
    });
  });
}
