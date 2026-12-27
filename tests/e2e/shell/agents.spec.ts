/**
 * The agents feature's workbench modules wherever config/workbench.ts puts them (runs and spaces on the Agents tab,
 * the rest in the Lab): the Agents tab's route × {loading, empty, error, populated} × {light, dark} matrix on runs;
 * every module populated with axe and the data-ui check in both schemes, reached by its old `?view=` link; the
 * Agents tab's "Set up your AI" links into the Lab; and the flows that cross components — a background run that
 * finishes and lands in the notification center, a connector waiting for sign-in, a detail sheet in the URL (Back
 * closes it) and the palette-style `?new` link that opens a "new" dialog.
 */
import type { Locator, Page } from '@playwright/test';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { WORKBENCH } from '../../../config/workbench.ts';
import type { AgentViewId } from '../../../src/features/agents/params.ts';
import { expect, test } from '../fixtures.ts';
import { describeRouteStates } from './route-states.ts';
import { en, featureEnabled, reapplyScheme, SCHEMES } from './support.ts';

test.skip(!featureEnabled('agents'), 'the agents feature is disabled in config/features.ts');

/** What each view's StateView region is called, and its empty and error titles. */
const VIEW_TEXT: Readonly<Record<AgentViewId, { region: string; empty: string; error: string; tab: string }>> = {
  runs: {
    region: en.agents.runs.regionLabel,
    empty: en.agents.runs.empty.title,
    error: en.agents.runs.errorTitle,
    tab: en.agents.views.runs,
  },
  assistants: {
    region: en.agents.assistants.regionLabel,
    empty: en.agents.assistants.empty.title,
    error: en.agents.assistants.errorTitle,
    tab: en.agents.views.assistants,
  },
  spaces: {
    region: en.agents.spaces.regionLabel,
    empty: en.agents.spaces.empty.title,
    error: en.agents.spaces.errorTitle,
    tab: en.agents.views.spaces,
  },
  knowledge: {
    region: en.agents.knowledge.regionLabel,
    empty: en.agents.knowledge.empty.title,
    error: en.agents.knowledge.errorTitle,
    tab: en.agents.views.knowledge,
  },
  prompts: {
    region: en.agents.prompts.regionLabel,
    empty: en.agents.prompts.empty.title,
    error: en.agents.prompts.errorTitle,
    tab: en.agents.views.prompts,
  },
  memory: {
    // The shared notes list, every note with its "Applies to" filter (src/app/memory, `all`).
    region: en.memory.notes.region.all,
    empty: en.agents.memory.empty.title,
    error: en.agents.memory.errorTitle,
    tab: en.agents.views.memory,
  },
  connectors: {
    region: en.agents.connectors.regionLabel,
    empty: en.agents.connectors.empty.title,
    error: en.agents.connectors.errorTitle,
    tab: en.agents.views.connectors,
  },
  tools: {
    region: en.agents.tools.regionLabel,
    empty: en.agents.tools.empty.title,
    error: en.agents.tools.errorTitle,
    tab: en.agents.views.tools,
  },
};

/** The agents modules this build has (capability on, not placed `'off'`), in config/workbench.ts's order. */
const isAgentView = (id: string): id is AgentViewId => Object.hasOwn(VIEW_TEXT, id);
const MODULES = (Object.keys(WORKBENCH) as (keyof typeof WORKBENCH)[])
  .filter((id) => WORKBENCH[id] !== 'off')
  .filter(isAgentView)
  .filter((id) => CAPABILITIES.agents[id]);
/** `?view=<module>`: the Agents tab's view, or an old link that lands where the module lives now. */
const view = (id: AgentViewId): Readonly<Record<string, string>> => ({ view: id });
/**
 * A module's heading where a host shows it as a section (the Lab): its h2 outside the host's navigation, whose
 * group headings may share its name (the Knowledge module in the Knowledge group).
 */
const sectionHeading = (page: Page, name: string): Locator =>
  page.getByRole('heading', { level: 2, name, exact: true }).and(page.locator(':not(nav *)'));
/** Where a module's page is: the Agents tab (placed `'owner'`) or the Lab (the default). */
const where = (id: AgentViewId): RegExp => (WORKBENCH[id] === 'owner' ? /\/agents\?/ : new RegExp(`/lab/${id}`));

if (CAPABILITIES.agents.runs && WORKBENCH.runs === 'owner') {
  const text = VIEW_TEXT.runs;
  describeRouteStates({
    id: 'agents',
    title: en.shell.routes.agents,
    region: text.region,
    emptyText: text.empty,
    errorTitle: text.error,
    // The run, assistant, space… cards (the memory and tool lists hold listitems too).
    populatedRole: 'listitem',
  });
}

test.describe('views', () => {
  for (const scheme of SCHEMES) {
    test.describe(`${scheme} scheme`, () => {
      test.use({ colorScheme: scheme });
      for (const id of MODULES) {
        test(`${id}: populated, axe and data-ui`, async ({ page, scenario, a11y, dataUi }) => {
          await scenario.goto('agents', null, view(id));
          await expect(page).toHaveURL(where(id));
          await reapplyScheme(page, scheme);
          if (WORKBENCH[id] === 'owner') {
            await expect(page.getByRole('tab', { name: VIEW_TEXT[id].tab })).toHaveAttribute('aria-selected', 'true');
          } else {
            await expect(sectionHeading(page, VIEW_TEXT[id].tab)).toBeVisible();
          }
          const region = page.getByRole('region', { name: VIEW_TEXT[id].region });
          await expect(region).toHaveAttribute('aria-busy', 'false');
          await expect(region.getByRole('listitem').first()).toBeVisible();
          await a11y.expectNoViolations();
          await dataUi.expectAllStamped();
        });
      }
    });
  }
});

test.describe('set up your AI', () => {
  const moved = MODULES.filter((id) => WORKBENCH[id] === 'lab');
  test.skip(moved.length === 0, 'every agents module is on the Agents tab');

  test('the Agents tab links each module that lives in the Lab, and the link opens it there', async ({
    page,
    scenario,
  }) => {
    await scenario.goto('agents');
    // With no module on the Agents tab itself, the links are the page (no tabs: src/app/workbench/WorkbenchViews.tsx).
    if (MODULES.some((id) => WORKBENCH[id] === 'owner')) {
      await page.getByRole('tab', { name: en.workbench.elsewhere.title }).click();
    }
    const links = page.getByRole('navigation', { name: en.workbench.elsewhere.label });
    for (const id of moved) {
      await expect(links.getByRole('link', { name: new RegExp(VIEW_TEXT[id].tab) })).toHaveAttribute(
        'href',
        `/lab/${id}`,
      );
    }
    const target = moved[0];
    if (target === undefined) return;
    await links.getByRole('link', { name: new RegExp(VIEW_TEXT[target].tab) }).click();
    await expect(page).toHaveURL(new RegExp(`/lab/${target}$`));
    await expect(sectionHeading(page, VIEW_TEXT[target].tab)).toBeVisible();
    await expect(page.getByRole('region', { name: VIEW_TEXT[target].region })).toBeVisible();
  });
});

test.describe('runs', () => {
  test.skip(!CAPABILITIES.agents.runs, 'runs are switched off');

  test('a started run finishes in the background and notifies', async ({ page, scenario }) => {
    test.slow();
    await scenario.goto('agents', null, view('runs'));
    await page.getByRole('button', { name: en.agents.runs.newRun }).click();
    const dialog = page.getByRole('dialog', { name: en.agents.runs.dialog.title });
    await dialog.getByRole('textbox', { name: en.agents.runs.dialog.promptLabel }).fill('Compare three note apps');
    await dialog.getByRole('button', { name: en.agents.runs.dialog.submit }).click();
    await expect(dialog).toBeHidden();
    const card = page.getByRole('listitem').filter({ hasText: 'Compare three note apps' });
    await expect(card).toBeVisible();
    // Queued, then four steps (about 8 s in the mock), followed live by the list.
    await expect(card.getByText(en.ui.run.status.succeeded)).toBeVisible({ timeout: 20_000 });
    await expect(card.getByRole('button', { name: en.agents.runs.openResult })).toBeVisible();
  });

  test('a run’s sheet is in the URL and Back closes it', async ({ page, scenario }) => {
    await scenario.goto('agents', null, view('runs'));
    await page
      .getByRole('button', { name: /Competitor pricing review/ })
      .first()
      .click();
    const sheet = page.getByRole('dialog', { name: 'Competitor pricing review' });
    await expect(sheet.getByRole('list', { name: en.agents.runs.sheet.steps })).toBeVisible();
    expect(new URL(page.url()).searchParams.get('run')).toBe('run-competitors');
    await page.goBack();
    await expect(sheet).toBeHidden();
  });
});

test.describe('connectors', () => {
  test.skip(!CAPABILITIES.agents.connectors, 'connectors are switched off');

  test('the palette’s ?new link opens "Add a connector"; a new one offers its sign-in page', async ({
    page,
    scenario,
  }) => {
    await scenario.goto('agents', null, { ...view('connectors'), new: '' });
    const dialog = page.getByRole('dialog', { name: en.agents.connectors.dialog.title });
    await dialog.getByRole('textbox', { name: en.agents.common.nameLabel }).fill('Docs');
    await dialog
      .getByRole('textbox', { name: en.agents.connectors.dialog.urlLabel })
      .fill('https://docs.example.com/mcp');
    await dialog.getByRole('button', { name: en.agents.connectors.dialog.create }).click();
    const sheet = page.getByRole('dialog', { name: 'Docs' });
    await expect(sheet.getByText(en.agents.connectors.status.needs_auth)).toBeVisible();
    await sheet.getByRole('button', { name: en.agents.connectors.connect, exact: true }).click();
    await expect(sheet.getByRole('link', { name: en.agents.connectors.openSignIn })).toHaveAttribute(
      'href',
      /^https:\/\/auth\.example\.com\//,
    );
    // The backend finishes the sign-in on its own page; the sheet follows it.
    await expect(sheet.getByText(en.agents.connectors.status.connected)).toBeVisible({ timeout: 15_000 });
  });
});
