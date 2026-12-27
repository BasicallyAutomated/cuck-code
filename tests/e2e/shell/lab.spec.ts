/**
 * The Lab, the AI workbench: its sections grouped in a navigation (a sidebar on wide layouts, a list → detail on
 * phones), one section per URL (`/lab/<module>`), old `?view=` links landing on their sections; then the lab feature's
 * own modules: the trace search and status filter (Traces), an experiment switch saved through PATCH (and rolled back
 * with a toast when it fails), a suite run through POST (Evals) — a busy Run button, then the new results and one
 * announcement — and Compare. Each module passes axe and the data-ui check in both schemes, and Traces passes the
 * shared route × states matrix. The shell on a page with many controls (Experiments): a toast never covers the bottom
 * tabs, and reverse tabbing never leaves focus under the sticky page header. Placements: ./workbench.spec.ts.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { WORKBENCH } from '../../../config/workbench.ts';
import { DEFAULT_MOCK_SEED } from '../../../src/mocks/index.ts';
import { generateLabSnapshot } from '../../../src/mocks/lab.mock.ts';
import { endpoint, type ScenarioInput } from '../../harness/scenario.ts';
import { announcements, recordAnnouncements } from '../../harness/announcements.ts';
import { expect, test, type ScenarioFixture } from '../fixtures.ts';
import type { Page } from '@playwright/test';
import { describeReflow } from '../reflow.ts';
import { describeRouteStates } from './route-states.ts';
import {
  clickNavDestination,
  en,
  featureEnabled,
  fill,
  isCompact,
  reapplyScheme,
  SAMPLE_HEADING,
  SAMPLE_PAGE,
  SCHEMES,
} from './support.ts';

test.skip(!featureEnabled('lab'), 'the lab feature is disabled in config/features.ts');

/** Whether this build shows a Lab module (config/workbench.ts: cc/night placed evals, experiments and traces off). */
const SHOWN = {
  traces: WORKBENCH.traces !== 'off',
  experiments: WORKBENCH.experiments !== 'off',
  evals: WORKBENCH.evals !== 'off',
} as const;
const OFF = (id: keyof typeof SHOWN): string => `the Lab's ${id} are placed off in config/workbench.ts`;

/** `?view=<module>`: an old Lab link (or a module id), which lands on `/lab/<module>`. */
const labView = (view: string): Readonly<Record<string, string>> => ({ view });

// Traces, the Lab's own first module: the states matrix.
if (SHOWN.traces) {
  describeRouteStates({
    id: 'lab',
    title: en.shell.routes.lab,
    region: en.lab.regions.traces,
    emptyText: en.lab.empty.title,
    errorTitle: en.lab.errorTitle,
    populatedRole: 'row',
    params: labView('traces'),
  });
}

// The first section is in tests/e2e/reflow.spec.ts with every page; these are the Lab's own.
describeReflow([
  ...(SHOWN.experiments ? [{ name: 'lab (experiments)', target: 'lab', params: labView('experiments') } as const] : []),
  ...(SHOWN.evals ? [{ name: 'lab (evals)', target: 'lab', params: labView('evals') } as const] : []),
]);

const snapshot = generateLabSnapshot(DEFAULT_MOCK_SEED);
const SECTIONS = [
  ...(SHOWN.traces ? [{ id: 'traces', name: en.lab.views.traces } as const] : []),
  ...(SHOWN.experiments ? [{ id: 'experiments', name: en.lab.views.experiments } as const] : []),
  ...(SHOWN.evals ? [{ id: 'evals', name: en.lab.views.evals } as const] : []),
  // Dev and e2e builds only (flags, analytics, tours): the e2e build has it.
  { id: 'platform', name: en.lab.views.platform },
  ...(CAPABILITIES.lab.compare ? [{ id: 'compare', name: en.lab.views.compare }] : []),
] as const;
const SECTION_NAMES: Readonly<Record<string, string>> = Object.fromEntries(
  SECTIONS.map((section) => [section.id, section.name]),
);

/** Opens `/lab/<module>` under a mock scenario and waits for the section's heading. */
async function gotoSection(page: Page, scenario: ScenarioFixture, id: string, input?: ScenarioInput): Promise<void> {
  await scenario.gotoPath(scenario.url('lab', input).replace(/^\/lab/, `/lab/${id}`));
  // Exact: the section's own panels have level-2 headings that contain its name ("Traces today", "Recent traces").
  await expect(page.getByRole('heading', { level: 2, name: SECTION_NAMES[id] ?? id, exact: true })).toBeVisible();
}

const traceCount = (count: number): string =>
  fill(count === 1 ? en.lab.investigate.shown.one : en.lab.investigate.shown.other, { count: String(count) });

test.describe('sections', () => {
  test.skip(!SHOWN.traces || !SHOWN.evals, `${OFF('traces')} (or evals): the walk opens both`);
  test('the navigation groups the sections and opens one per URL, with the current one marked', async ({
    page,
    scenario,
  }) => {
    await scenario.goto('lab');
    const nav = page.getByRole('navigation', { name: en.lab.navLabel });
    if (await isCompact(page)) {
      // Phones: the list is the page, each section with a line about it; one opens with a way back.
      const traces = nav.getByRole('link', { name: new RegExp(en.lab.views.traces) });
      await expect(traces).toContainText(en.lab.viewDescriptions.traces);
      await traces.click();
      await expect(page).toHaveURL(/\/lab\/traces$/);
      await expect(page.getByRole('heading', { level: 2, name: en.lab.views.traces, exact: true })).toBeVisible();
      await expect(nav).toHaveCount(0);
      await page.getByRole('button', { name: en.lab.back }).click();
      await expect(page).toHaveURL(/\/lab$/);
      await expect(nav).toBeVisible();
      return;
    }
    if ((await page.locator('html').getAttribute('data-layout')) === 'medium') {
      await page.getByRole('button', { name: en.shell.sidebar.open }).click();
    }
    await expect(nav.getByRole('heading', { name: en.workbench.groups.observe })).toBeVisible();
    await expect(nav.getByRole('heading', { name: en.workbench.groups.evaluate })).toBeVisible();
    // Groups with nothing placed in them do not show: runs, Orchestrate's only module, lives on the Agents page.
    await expect(nav.getByRole('heading', { name: en.workbench.groups.models })).toBeVisible();
    await expect(nav.getByRole('heading', { name: en.workbench.groups.orchestrate })).toHaveCount(0);
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
    await nav.getByRole('link', { name: en.lab.views.evals }).click();
    await expect(page).toHaveURL(/\/lab\/evals$/);
    await expect(page.getByRole('heading', { level: 2, name: en.lab.views.evals, exact: true })).toBeVisible();
    if ((await page.locator('html').getAttribute('data-layout')) === 'medium') {
      await page.getByRole('button', { name: en.shell.sidebar.open }).click();
    }
    await expect(nav.locator('[aria-current="page"]')).toHaveText(en.lab.views.evals);
  });

  test('old ?view= links land on their sections; an unknown section goes to the Lab', async ({ page, scenario }) => {
    await scenario.goto('lab', null, labView('test'));
    await expect(page).toHaveURL(/\/lab\/evals(\?|$)/);
    const firstSuite = snapshot.suites[0];
    if (!firstSuite) throw new Error('no suites in the mock');
    await expect(page.getByRole('heading', { level: 3, name: firstSuite.name })).toBeVisible();

    await scenario.goto('lab', null, labView('investigate'));
    await expect(page).toHaveURL(/\/lab\/traces(\?|$)/);

    await scenario.gotoPath('/lab/nonsense');
    await expect(page).toHaveURL(/\/lab$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(en.shell.routes.lab);
  });
});

test.describe('traces', () => {
  test.skip(!SHOWN.traces, OFF('traces'));
  test('search and the status filter narrow the traces', async ({ page, scenario }) => {
    await gotoSection(page, scenario, 'traces');
    const { traces } = snapshot.investigate;
    // The traces tile (the latency tile above carries its own, visually hidden, data table).
    const tile = page
      .locator('[data-ui="tile"]')
      .filter({ has: page.getByRole('heading', { name: en.lab.investigate.tracesTitle }) });
    const rows = tile.locator('table tbody tr');
    await expect(page.getByText(traceCount(traces.length))).toBeVisible();
    await expect(rows).toHaveCount(traces.length);

    const search = page.getByRole('searchbox', { name: en.lab.investigate.search.label });
    await search.fill('model-fast');
    const fast = traces.filter((trace) => trace.model === 'model-fast');
    expect(fast.length).toBeGreaterThan(0);
    await expect(rows).toHaveCount(fast.length);
    await expect(page.getByText(traceCount(fast.length))).toBeVisible();

    await search.fill('');
    await page
      .getByRole('group', { name: en.lab.investigate.statusFilter })
      .getByRole('button', { name: en.lab.investigate.filter.error })
      .click();
    const failed = traces.filter((trace) => trace.status === 'error');
    expect(failed.length).toBeGreaterThan(0);
    await expect(rows).toHaveCount(failed.length);
    for (const row of await rows.all()) await expect(row).toContainText(en.lab.investigate.status.error);

    await search.fill('no trace says this');
    await expect(page.getByText(en.lab.investigate.noMatch.title)).toBeVisible();
    await expect(tile.locator('table')).toHaveCount(0);
  });
});

test.describe('experiments', () => {
  test.skip(!SHOWN.experiments, OFF('experiments'));
  const off = snapshot.experiments.find((experiment) => !experiment.enabled);

  test('a switch saves the experiment and keeps the server’s answer across navigation', async ({ page, scenario }) => {
    if (!off) throw new Error('the mock has no experiment that is off');
    await gotoSection(page, scenario, 'experiments');
    const control = page.getByRole('listitem', { name: off.name }).getByRole('switch', { name: en.lab.manage.serving });
    await expect(control).not.toBeChecked();
    await control.click();
    await expect(control).toBeChecked();
    await expect(page.getByText(en.lab.manage.saveFailed)).toHaveCount(0);

    // Away and back (client-side): the page reads the snapshot the server answered, still on.
    await clickNavDestination(page, SAMPLE_PAGE);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(SAMPLE_HEADING);
    await page.goBack();
    await expect(page.getByRole('heading', { level: 1, includeHidden: true })).toHaveText(en.shell.routes.lab);
    // On phones the page sits in "More" (more tabs than the bar holds): Back reopens that sheet over the page.
    const more = page.getByRole('dialog', { name: en.shell.navMore.title });
    if (await more.isVisible()) await page.keyboard.press('Escape');
    await expect(more).toBeHidden();
    await expect(
      page.getByRole('listitem', { name: off.name }).getByRole('switch', { name: en.lab.manage.serving }),
    ).toBeChecked();
  });

  test('a failed save rolls the switch back and says so', async ({ page, scenario }) => {
    if (!off) throw new Error('the mock has no experiment that is off');
    await gotoSection(page, scenario, 'experiments', endpoint('updateLabExperiment', 'error'));
    const control = page.getByRole('listitem', { name: off.name }).getByRole('switch', { name: en.lab.manage.serving });
    await control.click();
    await expect(page.getByText(en.lab.manage.saveFailed).filter({ visible: true }).first()).toBeVisible();
    await expect(control).not.toBeChecked();
  });
});

test.describe('evals', () => {
  test.skip(!SHOWN.evals, OFF('evals'));
  test('Run suite shows a busy button, then the new results, announced once', async ({ page, scenario }) => {
    const never = snapshot.suites.find((suite) => suite.lastRun === null);
    if (!never) throw new Error('the mock has no suite that never ran');
    await gotoSection(page, scenario, 'evals');
    await recordAnnouncements(page);
    const card = page.getByRole('listitem', { name: never.name });
    await expect(card.getByText(en.lab.test.neverRun, { exact: false })).toBeVisible();

    const run = card.getByRole('button', { name: en.lab.test.run });
    await run.click();
    await expect(run).toHaveAttribute('aria-busy', 'true');
    // Busy, the button stays focusable (aria-disabled), so focus is not lost while the suite runs.
    await expect(run).toHaveAttribute('aria-disabled', 'true');

    await expect(card.getByRole('meter', { name: en.lab.test.passing })).toBeVisible({ timeout: 15_000 });
    await expect(run).not.toHaveAttribute('aria-busy', 'true');
    await expect(card.getByText(en.lab.test.neverRun, { exact: false })).toHaveCount(0);
    // "{suite} finished: {passed} passed, {failed} failed", for this suite.
    const prefix = fill(en.lab.test.finished, { suite: never.name }).split('{passed}')[0] ?? never.name;
    const finished = (text: string): boolean => text.startsWith(prefix);
    await expect
      .poll(async () => (await announcements(page)).map((entry) => entry.text).filter(finished))
      .toHaveLength(1);
  });
});

test.describe('compare', () => {
  test.skip(!CAPABILITIES.lab.compare, 'lab.compare is off in config/capabilities.ts');

  test('one prompt streams into two columns, then Stop all and a new comparison', async ({ page, scenario }) => {
    await gotoSection(page, scenario, 'compare');
    await recordAnnouncements(page);
    await page.getByRole('textbox', { name: en.lab.compare.prompt.label }).fill('How do workers keep the page smooth?');
    await page.getByRole('button', { name: en.lab.compare.run }).click();
    const grid = page.getByRole('group', { name: en.lab.compare.resultsLabel });
    const swift = grid.getByRole('region', { name: 'Swift', exact: true });
    const kestrel = grid.getByRole('region', { name: 'Kestrel', exact: true });
    // Both columns stream at once: each is busy while its reply arrives, then says it is done.
    await expect(swift).toHaveAttribute('aria-busy', 'true');
    await expect(kestrel).toHaveAttribute('aria-busy', 'true');
    await expect(swift.getByText(en.lab.compare.status.done)).toBeVisible({ timeout: 30_000 });
    await expect(kestrel.getByText(en.lab.compare.status.done)).toBeVisible({ timeout: 30_000 });
    await expect(kestrel).toContainText('Short version');
    await expect(swift).toContainText('keeps long conversations fast');
    await expect
      .poll(async () => (await announcements(page)).map((entry) => entry.text))
      .toContain(en.lab.compare.finished);

    // A new comparison, stopped while it streams.
    await page.getByRole('button', { name: en.lab.compare.reset }).click();
    await expect(grid).toHaveCount(0);
    await page.getByRole('button', { name: en.lab.compare.run }).click();
    await expect(swift).toHaveAttribute('aria-busy', 'true');
    await page.getByRole('button', { name: en.lab.compare.stopAll }).click();
    await expect(swift.getByText(en.lab.compare.status.stopped, { exact: true })).toBeVisible();
    await expect(kestrel.getByText(en.lab.compare.status.stopped, { exact: true })).toBeVisible();
  });

  test('a prompt and two or three models are required', async ({ page, scenario }) => {
    await gotoSection(page, scenario, 'compare');
    await page.getByRole('checkbox', { name: 'Swift' }).uncheck();
    await page.getByRole('button', { name: en.lab.compare.run }).click();
    await expect(page.getByRole('link', { name: en.lab.compare.prompt.required })).toBeVisible();
    await expect(page.getByRole('link', { name: en.lab.compare.models.count })).toBeVisible();
    await expect(page.getByRole('group', { name: en.lab.compare.resultsLabel })).toHaveCount(0);
  });

  for (const scheme of SCHEMES) {
    test(`finished answers pass axe and the data-ui check (${scheme})`, async ({ page, scenario, a11y, dataUi }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await gotoSection(page, scenario, 'compare');
      await reapplyScheme(page, scheme);
      await page.getByRole('textbox', { name: en.lab.compare.prompt.label }).fill('Compare these');
      await page.getByRole('button', { name: en.lab.compare.run }).click();
      const grid = page.getByRole('group', { name: en.lab.compare.resultsLabel });
      await expect(grid.getByText(en.lab.compare.status.done)).toHaveCount(2, { timeout: 30_000 });
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
      await a11y.expectNoViolations();
      await dataUi.expectAllStamped();
    });
  }
});

for (const scheme of SCHEMES) {
  test.describe(`${scheme} scheme`, () => {
    test.use({ colorScheme: scheme });
    for (const section of SECTIONS) {
      test(`${section.id} section passes axe and the data-ui check`, async ({ page, scenario, a11y, dataUi }) => {
        await gotoSection(page, scenario, section.id);
        await reapplyScheme(page, scheme);
        await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
        await a11y.expectNoViolations();
        await dataUi.expectAllStamped();
      });
    }
  });
}

test.describe('toasts and primary navigation', () => {
  test.skip(!SHOWN.experiments, OFF('experiments'));
  test('on the bottom-tabs layout a toast sits above the tabs, and every tab stays tappable', async ({
    page,
    scenario,
  }) => {
    await gotoSection(page, scenario, 'experiments', endpoint('updateLabExperiment', 'error'));
    test.skip(
      (await page.locator('html').getAttribute('data-layout')) !== 'compact',
      'bottom tabs are the compact layout only',
    );
    await page.getByRole('switch', { name: en.lab.manage.serving }).first().click();
    const region = page.locator('[data-ui="toast-region"]');
    await expect(region.getByText(en.lab.manage.saveFailed)).toBeVisible();

    const nav = page.getByRole('navigation', { name: en.shell.primaryNav });
    const toastBox = await region.boundingBox();
    const navBox = await nav.boundingBox();
    if (!toastBox || !navBox) throw new Error('missing geometry');
    expect(toastBox.y + toastBox.height, 'toast bottom vs tab bar top').toBeLessThanOrEqual(navBox.y + 0.5);

    // What a tap at each tab's centre lands on is that tab (not the toast).
    for (const link of await nav.getByRole('link').all()) {
      const hit = await link.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return target !== null && element.contains(target);
      });
      expect(hit, await link.innerText()).toBe(true);
    }
  });
});

test.describe('focus not obscured (WCAG 2.4.11)', () => {
  test.skip(!SHOWN.experiments, OFF('experiments'));
  test('Shift+Tab through the page never leaves the focused control under the sticky header', async ({
    page,
    scenario,
  }) => {
    await gotoSection(page, scenario, 'experiments');
    await expect(page.getByRole('switch', { name: en.lab.manage.serving }).first()).toBeVisible();
    // Start from the last tab stop in the page content (focusing it scrolls the page to the bottom).
    await page.locator('main').evaluate((main) => {
      const stops = [...main.querySelectorAll<HTMLElement>('*')].filter(
        (element) => element.tabIndex >= 0 && !element.closest('header') && element.checkVisibility(),
      );
      stops.at(-1)?.focus();
    });

    /** The focused control and how far the header covers it, or why the walk ends. */
    const covered = (): { readonly stop: string | null; readonly overlap: number } => {
      const active = document.activeElement;
      const header = document.querySelector('main header');
      if (!(active instanceof HTMLElement) || header === null || !active.closest('main') || header.contains(active))
        return { stop: null, overlap: 0 };
      // The page's scroll region is itself a tab stop; it contains the header, so it is never "under" it.
      if (active.contains(header)) return { stop: 'scroll region', overlap: 0 };
      const control = active.getBoundingClientRect();
      const bar = header.getBoundingClientRect();
      // A focusable container taller than the room below the header (a tab panel holding a whole view) cannot be
      // wholly below it: for those the bar is "not entirely hidden" (WCAG 2.4.11): some of it must still show.
      const room = window.innerHeight - bar.bottom;
      if (control.height > room) {
        const shown = Math.min(control.bottom, window.innerHeight) - Math.max(control.top, bar.bottom);
        return {
          stop: `container ${active.getAttribute('role') ?? active.tagName.toLowerCase()}`,
          overlap: shown > 0 ? 0 : 1,
        };
      }
      const overlap = Math.min(control.bottom, bar.bottom) - Math.max(control.top, bar.top);
      const name = active.getAttribute('aria-label') ?? active.textContent.trim().slice(0, 40);
      return { stop: `${active.tagName.toLowerCase()} "${name}"`, overlap: Math.max(0, overlap) };
    };

    const visited: string[] = [];
    for (let presses = 0; presses < 80; presses++) {
      await page.keyboard.press('Shift+Tab');
      const { stop } = await page.evaluate(covered);
      if (stop === null) break;
      visited.push(stop);
      // Focus scrolling may settle over a frame or two; a covered control stays covered.
      await expect.poll(async () => (await page.evaluate(covered)).overlap, { message: stop }).toBeLessThanOrEqual(0.5);
    }
    // The walk reached every other control of the section (each serving switch; it starts on the last) before it
    // left the content.
    const switches = await page.getByRole('switch', { name: en.lab.manage.serving }).count();
    expect(switches).toBeGreaterThan(1);
    expect(visited.length).toBeGreaterThanOrEqual(switches - 1);
  });
});
