/**
 * Code: the project picker × {loading, empty, error, populated} × {light, dark} with axe and the data-ui check; the
 * open project in the same states; the IDE on wide layouts (keyboard through the file tree, the editor's tabs and
 * the panels; Go to file and the palette's commands; a terminal); and the mock agent's "fix the failing test" end to
 * end — plan, read, the edit accepted from its card, the test run allowed, the tests passing, the file fixed. Phones
 * (the chat-first view, A2.38) are ./code.phone.spec.ts.
 */
import type { Page } from '@playwright/test';
import { paths } from '../../../src/app/route-paths.ts';
import { CODE_ACTION_PARAM, CODE_PROJECT_PARAM } from '../../../src/features/code/params.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import { expect, test } from '../fixtures.ts';
import { describeRouteStates } from './route-states.ts';
import { en, featureEnabled, isCompact, reapplyScheme, SCHEMES, STATES } from './support.ts';

describeRouteStates({
  id: 'code',
  title: en.shell.routes.code,
  region: en.code.projects.regionLabel,
  emptyText: en.code.projects.empty.title,
  errorTitle: en.code.projects.errorTitle,
  populatedRole: 'listitem',
});

const copy = en.code;
const projectUrl = (extra: Readonly<Record<string, string>> = {}): string =>
  `${paths.route('code')}?${new URLSearchParams({ [CODE_PROJECT_PARAM]: SAMPLE_PROJECT_ID, ...extra }).toString()}`;

const workspace = (page: Page) => page.getByRole('region', { name: copy.workspace.label });
const agentField = (page: Page) => page.getByRole('textbox', { name: copy.agent.composer.cuck });
const conversation = (page: Page) => page.getByRole('region', { name: copy.agent.transcript });

/** Waits for the agent's session to load (its composer is enabled then). */
async function agentReady(page: Page): Promise<void> {
  await expect(agentField(page)).toBeEnabled({ timeout: 15_000 });
}

test.describe('code', () => {
  test.skip(!featureEnabled('code'), 'the code feature is disabled in config/features.ts');

  for (const scheme of SCHEMES) {
    test.describe(`project (${scheme})`, () => {
      test.use({ colorScheme: scheme });
      for (const state of STATES) {
        test(`project · ${state}`, async ({ page, scenario, a11y, dataUi }) => {
          await scenario.gotoPath(projectUrl({ mock: state }));
          await reapplyScheme(page, scheme);
          await expect(page.locator('h1')).toHaveCount(1);
          const region = page.getByRole('region', { name: copy.workspace.project });
          await expect(region).toHaveAttribute('aria-busy', state === 'loading' ? 'true' : 'false');
          if (state === 'error') {
            await expect(region.getByRole('alert').first()).toContainText(copy.workspace.errorTitle);
          } else if (state !== 'loading') {
            await expect(page.locator('h1')).toHaveText('tiny-math');
            if (await isCompact(page)) {
              await expect(page.getByRole('tablist', { name: en.ui.chat.phone.views })).toBeVisible();
            } else {
              await expect(workspace(page)).toBeVisible();
            }
          }
          await a11y.expectNoViolations();
          await dataUi.expectAllStamped();
        });
      }
    });
  }

  test('wide: keyboard through the tree, the editor tabs and the panels', async ({ page, scenario, a11y }) => {
    await scenario.gotoPath(projectUrl());
    test.skip(await isCompact(page), 'the IDE is for medium and expanded layouts');
    const tree = page.getByRole('tree', { name: copy.explorer.label });
    await tree.getByRole('treeitem', { name: 'src' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(tree.getByRole('treeitem', { name: 'math.ts' })).toBeVisible();
    await tree.getByRole('treeitem', { name: 'math.ts' }).focus();
    await page.keyboard.press('Enter');
    const tabs = page.getByRole('tablist', { name: copy.editor.tabs });
    await expect(tabs.getByRole('tab', { name: /math\.ts/ })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('textbox', { name: `Editor, src/math.ts` })).toBeVisible();

    // A second file, then the arrows and Enter move between the tabs (manual activation).
    await tree.getByRole('treeitem', { name: 'README.md' }).focus();
    await page.keyboard.press('Enter');
    await expect(tabs.getByRole('tab', { name: /README\.md/ })).toHaveAttribute('aria-selected', 'true');
    await tabs.getByRole('tab', { name: /README\.md/ }).focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Enter');
    await expect(tabs.getByRole('tab', { name: /math\.ts/ })).toHaveAttribute('aria-selected', 'true');

    // The bottom panel's views.
    const panel = page.getByRole('tablist', { name: copy.panel.label });
    await panel.getByRole('tab', { name: copy.panel.terminal }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(panel.getByRole('tab', { name: copy.panel.tests })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText(copy.panel.noTests.title)).toBeVisible();

    // The side bar's views.
    const sidebar = page.getByRole('tablist', { name: copy.sidebar.label });
    await sidebar.getByRole('tab', { name: copy.sidebar.changes }).click();
    await expect(page.getByText(copy.changes.clean)).toBeVisible();
    await a11y.expectNoViolations();
  });

  test('wide, a 900 px window: the Tests tab takes a click at its centre and its empty state scrolls, top first, to Run the tests', async ({
    page,
    scenario,
    isMobile,
  }) => {
    // A desktop window's wheel: mobile WebKit has no mouse wheel (Playwright refuses `mouse.wheel` there), and a phone
    // is never a 1440 px window.
    test.skip(isMobile, 'the wheel is a desktop window’s; mobile WebKit has none');
    // The overnight hunt's window (app hunts 3 and 17a): the splitter covered the tab, and the empty state, centred in
    // a short panel, cut its top off and left its button below the panel with nothing to scroll.
    await page.setViewportSize({ width: 1440, height: 900 });
    await scenario.gotoPath(projectUrl());
    test.skip(await isCompact(page), 'the IDE is for medium and expanded layouts');
    const tab = page.getByRole('tablist', { name: copy.panel.label }).getByRole('tab', { name: copy.panel.tests });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    const empty = page.getByText(copy.panel.noTests.title);
    const tabpanel = page.getByRole('tabpanel').filter({ has: empty });
    // The empty state's own button (the panel's toolbar has an icon button of the same name).
    const run = tabpanel.getByRole('button', { name: copy.panel.runTests });
    await expect(run).toHaveCount(1);
    // Top first: before any scrolling the empty state starts inside the panel, nothing of it cut off above. Its box,
    // not its title: at 200 % text the panel (51–93 px) is shorter than the empty state, so the title starts below
    // the fold and the wheel brings it with the rest. Centred (the CSS before 76ccdbf1), an overflowing one starts above.
    const startsInside = await empty.evaluate((node) => {
      const top = node.parentElement?.getBoundingClientRect().top;
      const panel = node.closest('[role="tabpanel"]')?.getBoundingClientRect();
      return top !== undefined && panel !== undefined && top >= panel.top - 1 && top < panel.bottom;
    });
    expect(startsInside).toBe(true);
    /**
     * Whether a person sees the button to click: wholly inside the tab panel's box when it fits there, its centre
     * inside when the panel is shorter than the button (200 % text on a phone: a 51 px panel, an 88 px button).
     */
    const reachable = () =>
      run.evaluate((node) => {
        const box = node.getBoundingClientRect();
        const panel = node.closest('[role="tabpanel"]')?.getBoundingClientRect();
        if (panel === undefined) return false;
        if (box.height <= panel.height) return box.top >= panel.top - 1 && box.bottom <= panel.bottom + 1;
        const centre = box.top + box.height / 2;
        return centre >= panel.top && centre <= panel.bottom;
      });
    // The person scrolls the panel with the wheel (no programmatic scroll) and reaches the button. Small steps: at
    // 200 % text a 93 px panel holds its 82 px button wholly over only ~11 px of scrolling, which a 400 px step jumps
    // past to the empty state's bottom padding.
    const panelBox = await tabpanel.boundingBox();
    await page.mouse.move((panelBox?.x ?? 0) + (panelBox?.width ?? 0) / 2, (panelBox?.y ?? 0) + 20);
    let reached = await reachable();
    for (let step = 0; step < 300 && !reached; step += 1) {
      await page.mouse.wheel(0, 5);
      reached = await reachable();
    }
    expect(reached).toBe(true);
  });

  test('wide: Go to file, a new terminal and the tests from the palette’s commands', async ({ page, scenario }) => {
    await scenario.gotoPath(projectUrl({ [CODE_ACTION_PARAM]: 'goto' }));
    test.skip(await isCompact(page), 'the IDE is for medium and expanded layouts');
    const dialog = page.getByRole('dialog', { name: copy.goToFile.label });
    await expect(dialog).toBeVisible();
    await page.keyboard.type('fmt');
    await dialog
      .getByRole('option', { name: /format\.ts/ })
      .first()
      .click();
    await expect(page.getByRole('tab', { name: /format\.ts/ }).first()).toHaveAttribute('aria-selected', 'true');
    // The command ran once: the param is gone.
    await expect(page).not.toHaveURL(new RegExp(`${CODE_ACTION_PARAM}=`));

    await scenario.gotoPath(projectUrl({ [CODE_ACTION_PARAM]: 'terminal' }));
    await expect(page.getByRole('textbox', { name: /Terminal 1/ })).toBeAttached({ timeout: 10_000 });

    await scenario.gotoPath(projectUrl({ [CODE_ACTION_PARAM]: 'tests' }));
    const results = page.getByRole('tree', { name: copy.panel.testResults });
    await expect(results).toBeVisible({ timeout: 15_000 });
    // The bottom panel's Tests tab (the side bar has a "Tests first" tab too).
    const panel = page.getByRole('tablist', { name: copy.panel.label });
    await expect(panel.getByRole('tab', { name: new RegExp(copy.panel.tests) })).toContainText('1');
  });

  test('"fix the failing test" end to end: plan → read → edit (accepted) → run the tests (allowed) → pass, then the starting context and a rewind', async ({
    page,
    scenario,
    a11y,
  }) => {
    test.setTimeout(60_000);
    await scenario.gotoPath(projectUrl());
    test.skip(await isCompact(page), 'phones: ./code.phone.spec.ts');
    // The agent's pane starts open in every IDE layout (2026-11-26); an older build or a closed pane: its toggle shows it.
    const show = page.getByRole('button', { name: copy.workspace.showAgent });
    await expect(
      page.getByRole('button', {
        name: new RegExp(`^(${copy.workspace.showAgent}|${copy.workspace.hideAgent})$`, 'u'),
      }),
    ).toBeVisible();
    if ((await show.count()) > 0) await show.click();
    await agentReady(page);
    await agentField(page).fill('fix the failing test');
    // Enter sends what the composer holds once the page has taken the text in (its Send enables then); Firefox once
    // read the Enter before the filled text reached the component, and nothing was sent (2026-11-19, two specs).
    await expect(
      page.locator('[data-ui="agent-composer"]').getByRole('button', { name: en.ui.chat.sendSlot.send }),
    ).toBeEnabled();
    await agentField(page).press('Enter');

    const chat = conversation(page);
    await expect(chat.getByRole('group', { name: en.ui.code.parts.kind.plan, exact: true })).toBeVisible({
      timeout: 15_000,
    });
    const edit = chat.getByRole('group', { name: 'Edit: src/math.ts', exact: true });
    await expect(edit).toContainText(en.ui.code.parts.fileEdit.status.pending, { timeout: 15_000 });
    await a11y.expectNoViolations();
    await edit.getByRole('button', { name: en.ui.code.parts.fileEdit.acceptAll }).click();
    await expect(edit).toContainText(en.ui.code.parts.fileEdit.status.applied, { timeout: 15_000 });

    const permission = chat.getByRole('group', { name: 'Permission: pnpm test', exact: true });
    await permission.getByRole('button', { name: en.ui.code.parts.permission.decision.allow_once }).click();
    const tests = chat.getByRole('group', { name: 'Tests: pnpm test', exact: true });
    await expect(tests).toContainText(en.ui.code.parts.testRun.status.passed, { timeout: 20_000 });
    await expect(chat).toContainText('All tests pass now', { timeout: 15_000 });
    await expect(agentField(page)).toBeEnabled();

    // The file on the project is fixed: open it.
    const tree = page.getByRole('tree', { name: copy.explorer.label });
    await tree.getByRole('treeitem', { name: 'src' }).click();
    // The tree draws the rows in its window: arrows move through it (and scroll) until math.ts is drawn.
    const math = tree.getByRole('treeitem', { name: 'math.ts' });
    for (let step = 0; step < 12 && !(await math.isVisible()); step++) await page.keyboard.press('ArrowDown');
    await math.click();
    await expect(page.getByRole('textbox', { name: 'Editor, src/math.ts' })).toContainText('a + b', {
      timeout: 10_000,
    });

    // The starting context (A2.31): what the next turn starts with, read when its disclosure opens.
    await page.getByRole('button', { name: copy.agent.context.show }).click();
    await expect(page.getByRole('term').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/tokens · model family/u)).toBeVisible();

    // Rewind (A2.16): back to before the turn, after a confirmation; the fix and the reply are gone.
    await chat.getByRole('button', { name: en.chatSurface.rewind.action }).last().click();
    await page.getByRole('alertdialog').getByRole('button', { name: en.chatSurface.rewind.confirm }).click();
    await expect(chat).not.toContainText('All tests pass now', { timeout: 15_000 });
    await expect(page.getByRole('textbox', { name: 'Editor, src/math.ts' })).toContainText('a - b', {
      timeout: 10_000,
    });
  });
});
