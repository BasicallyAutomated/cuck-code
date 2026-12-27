/**
 * The agent from the phone (A2.38), in the app on the phone projects (compact layout): chat first — the views' tab
 * bar at the top (Chat, Changes, Terminal, Files; A2.40), the mock agent's "fix the failing test" run as a progress
 * timeline, its edit and its test run waiting as large approval cards (every button at least 44 px tall), the edit's
 * diff one file at a time, accepted and allowed from the cards, the tests passing; the terminal read only; a file
 * opening read only. The keyboard and the real-device checks are the browser walk's and the owner's.
 */
import type { Locator, Page } from '@playwright/test';
import { paths } from '../../../src/app/route-paths.ts';
import { CODE_PROJECT_PARAM } from '../../../src/features/code/params.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import { expect, test } from '../fixtures.ts';
import { keyboard, modelKeyboard, PHONE, PHONE_KEYBOARD, visibleArea } from '../keyboard.ts';
import { en, featureEnabled, fill, isCompact } from './support.ts';

const phone = en.ui.chat.phone;
const projectUrl = (): string =>
  `${paths.route('code')}?${new URLSearchParams({ [CODE_PROJECT_PARAM]: SAMPLE_PROJECT_ID }).toString()}`;
const views = (page: Page) => page.getByRole('tablist', { name: phone.views });
// The one chat's conversation (2026-12-11): the phone's chat is the desk's, one article per message; it was the phone's own timeline.
const timeline = (page: Page) => page.getByRole('region', { name: en.code.agent.transcript });
const approval = (page: Page, text: string) => page.locator('[data-ui="phone-approval"]').filter({ hasText: text });

async function tallEnough(scope: Locator): Promise<void> {
  for (const button of await scope.getByRole('button').all()) {
    const box = await button.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
}

test.describe('code on a phone', () => {
  test.skip(!featureEnabled('code'), 'the code feature is disabled in config/features.ts');

  test('chat first: the timeline, large approval cards, one file’s diff, the tests passing', async ({
    page,
    scenario,
    a11y,
  }) => {
    test.setTimeout(60_000);
    await scenario.gotoPath(projectUrl());
    test.skip(!(await isCompact(page)), 'the phone view is the compact layout');
    await expect(views(page).getByRole('tab')).toHaveText([
      phone.chat,
      phone.changes,
      phone.terminal,
      phone.files,
      phone.preview,
      phone.session,
      phone.more,
    ]);
    for (const tab of await views(page).getByRole('tab').all()) {
      expect((await tab.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    // The session's tab bar is at the top, under the page header, inside the screen (A2.40, UI-SPEC CC-16: one tab
    // bar, the app's bottom tabs step aside in a session) — at the phone's own text size (a 256 px window, or 200%
    // text, scrolls the page as a whole instead, by the timeline's and the Code tab's floors).
    const viewport = page.viewportSize();
    const rootFont = await page.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).fontSize));
    if ((viewport?.height ?? 0) >= 500 && rootFont <= 20) {
      const bar = await views(page).boundingBox();
      expect(bar?.y ?? -1).toBeGreaterThanOrEqual(0);
      expect((bar?.y ?? 0) + (bar?.height ?? 0)).toBeLessThan((viewport?.height ?? 0) / 3);
      await expect(page.getByRole('navigation', { name: en.shell.primaryNav })).toBeHidden();
    }

    const composer = page.getByRole('textbox', { name: en.code.agent.composer.cuck });
    await expect(composer).toBeEnabled({ timeout: 15_000 });
    await composer.fill('fix the failing test');
    // Send sends what the composer holds once the page has taken the text in (its Send enables then). On a phone Enter
    // is a newline (one-chat decision D5, src/app/chat-surface/composer/keyboard.ts), so the button is the way.
    const send = page.locator('[data-ui="agent-composer"]').getByRole('button', { name: en.ui.chat.sendSlot.send });
    await expect(send).toBeEnabled();
    await send.click();

    await expect(timeline(page)).toContainText('fix the failing test');
    const edit = approval(page, 'src/math.ts');
    await expect(edit).toBeVisible({ timeout: 15_000 });
    // The conversation is the chat tab (2026-11-26): with an approval
    // waiting, the timeline still takes more than half of a phone's screen; the sections and openers are in More, the
    // waiting things one line each.
    const screen = page.viewportSize();
    if ((screen?.height ?? 0) >= 700 && rootFont <= 20) {
      const box = await timeline(page).boundingBox();
      expect((box?.height ?? 0) / (screen?.height ?? 1)).toBeGreaterThanOrEqual(0.55);
    }
    // The desk's message actions on the phone too (2026-11-26): your message has Copy, and More holds Edit and Resend.
    const yours = timeline(page)
      .getByRole('article')
      .filter({ has: page.getByText('fix the failing test', { exact: true }) })
      .getByRole('group', { name: en.chatSurface.message.actions });
    await expect(yours.getByRole('button', { name: en.ui.messageActions.copy })).toBeVisible();
    await yours.getByRole('button', { name: en.ui.messageActions.more }).click();
    await expect(page.getByRole('menuitem', { name: en.chatSurface.message.resend })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: en.ui.messageActions.edit })).toBeVisible();
    await page.keyboard.press('Escape');
    await tallEnough(edit);
    await a11y.expectNoViolations();

    // Its diff, one file at a time, then back to the chat to accept it.
    await edit.getByRole('button', { name: phone.approval.viewDiff }).click();
    await expect(page.locator('[data-ui="phone-diff"]')).toHaveCount(1);
    await expect(page.locator('[data-ui="phone-diff"]')).toContainText('src/math.ts');
    await views(page).getByRole('tab', { name: phone.chat }).click();
    await approval(page, 'src/math.ts').getByRole('button', { name: phone.approval.accept }).click();

    const run = approval(page, 'pnpm test');
    await expect(run).toBeVisible({ timeout: 15_000 });
    await tallEnough(run);
    await run.getByRole('button', { name: phone.approval.allowOnce }).click();
    await expect(timeline(page)).toContainText('All tests pass now', { timeout: 20_000 });
    await expect(page.locator('[data-ui="phone-approval"]')).toHaveCount(0);
  });

  test('the terminal is read only; a file opens read only with a way back', async ({ page, scenario, a11y }) => {
    await scenario.gotoPath(projectUrl());
    test.skip(!(await isCompact(page)), 'the phone view is the compact layout');
    await views(page).getByRole('tab', { name: phone.terminal }).click();
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await a11y.expectNoViolations();

    await views(page).getByRole('tab', { name: phone.files }).click();
    const tree = page.getByRole('tree', { name: en.code.explorer.label });
    await tree.getByRole('treeitem', { name: 'README.md' }).click();
    await expect(page.getByRole('textbox', { name: 'Editor, README.md' })).toBeVisible();
    await page.getByRole('button', { name: en.code.compact.backToFiles }).click();
    await expect(tree).toBeVisible();
  });
});

/**
 * The phone fills its screen and only its regions scroll (2026-11-30): the page under the app never moves for a
 * drag, the frame stays the viewport whatever scrolled the document (a keyboard on iOS, a framing host), a file
 * scrolls in the Files view by touch both ways, the live preview has its own view, and the desk's Session tab is a
 * view too. Chromium only: the touch drags are the DevTools protocol's synthesized gestures.
 */
test.describe('code on a phone: the screen, the scrollers, Preview and Session', { tag: '@skip-variants' }, () => {
  test.skip(!featureEnabled('code'), 'the code feature is disabled in config/features.ts');
  test.beforeEach(({ browserName }) => {
    test.skip(browserName !== 'chromium', 'touch gestures come from the DevTools protocol (Chromium only)');
  });

  /**
   * A touch drag: a finger down at the point, moved by the distances in steps, lifted (raw touch input through the
   * DevTools protocol, which the browser turns into a scroll as it would a finger's; its synthesized scroll gesture
   * scrolled nothing in headless Chromium).
   */
  async function drag(page: Page, x: number, y: number, distance: { readonly x?: number; readonly y?: number }) {
    const cdp = await page.context().newCDPSession(page);
    const steps = 15;
    const at = (step: number) => [
      { x: x + ((distance.x ?? 0) * step) / steps, y: y + ((distance.y ?? 0) * step) / steps },
    ];
    try {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
      for (let step = 1; step <= steps; step += 1) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(step) });
        await page.waitForTimeout(16);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(300);
    } finally {
      await cdp.detach().catch(() => undefined);
    }
  }

  /** The document's scroll and the app frame's box (main's parent), against the layout viewport. */
  const screenState = (page: Page) =>
    page.evaluate(() => {
      const frame = document.querySelector('main')?.parentElement?.getBoundingClientRect();
      return {
        scrollY: window.scrollY,
        top: Math.round(frame?.top ?? -1),
        bottom: Math.round(frame?.bottom ?? -1),
        height: window.innerHeight,
      };
    });

  test('the page never scrolls: drags leave it at 0, and the frame always fills the screen', async ({
    page,
    scenario,
  }) => {
    await scenario.gotoPath(projectUrl());
    test.skip(!(await isCompact(page)), 'the phone view is the compact layout');
    await expect(views(page)).toBeVisible();
    const bar = await views(page).boundingBox();
    const composer = await page.locator('[data-ui="agent-composer"]').boundingBox();
    if (bar === null || composer === null) throw new Error('the view tabs or the composer have no box');
    // Drags on parts that do not scroll (the tab row, the composer), up and down, as a thumb would.
    await drag(page, bar.x + bar.width / 2, bar.y + bar.height / 2, { y: 300 });
    await drag(page, bar.x + bar.width / 2, bar.y + bar.height / 2, { y: -100 });
    await drag(page, composer.x + composer.width / 2, composer.y + composer.height / 2, { y: -400 });
    const dragged = await screenState(page);
    expect(dragged.scrollY).toBe(0);
    expect(dragged).toMatchObject({ top: 0, bottom: dragged.height });
    // Whatever scrolls the document (iOS's keyboard, a framing host) never moves the frame off the screen.
    await page.evaluate(() => {
      document.body.append(Object.assign(document.createElement('div'), { id: 'probe-tall' }));
      document.querySelector<HTMLElement>('#probe-tall')?.style.setProperty('block-size', '200vh');
      window.scrollTo(0, 300);
    });
    const scrolled = await screenState(page);
    expect(scrolled).toMatchObject({ top: 0, bottom: scrolled.height });
    await page.screenshot({ path: test.info().outputPath('phone-screen.png') });
  });

  test('the composer sits right above the on-screen keyboard, whatever the browser panned', async ({
    page,
    scenario,
  }) => {
    // 2026-11-30: typing into the chat, the keyboard covered the composer. iOS Safari shrinks only the visual
    // viewport for it (../keyboard.ts models that); the frame is what the screen shows above it.
    await modelKeyboard(page);
    await page.setViewportSize(PHONE);
    await scenario.gotoPath(projectUrl());
    test.skip(!(await isCompact(page)), 'the phone view is the compact layout');
    const field = page.getByRole('textbox', { name: en.code.agent.composer.cuck });
    await expect(field).toBeEnabled({ timeout: 15_000 });
    await field.focus();
    const composer = page.locator('[data-ui="agent-composer"]');
    const onScreen = async (label: string): Promise<void> => {
      await expect
        .poll(
          async () => {
            const box = await composer.boundingBox();
            const visible = await visibleArea(page);
            return box !== null && box.y >= visible.top && box.y + box.height <= visible.bottom + 1;
          },
          { message: `${label}: the composer is on the screen, above the keyboard` },
        )
        .toBe(true);
      const tabs = await views(page).boundingBox();
      const visible = await visibleArea(page);
      expect(tabs?.y ?? -1, `${label}: the view tabs at the top are on the screen too`).toBeGreaterThanOrEqual(
        visible.top,
      );
      expect(await page.evaluate(() => window.scrollY), `${label}: the document never scrolls`).toBe(0);
    };
    await keyboard(page, { keyboard: PHONE_KEYBOARD });
    await onScreen('keyboard up');
    await keyboard(page, { keyboard: PHONE_KEYBOARD - 44 });
    await onScreen('predictive bar gone');
    await keyboard(page, { keyboard: PHONE_KEYBOARD, offsetTop: PHONE_KEYBOARD });
    await onScreen('panned all the way');
    await keyboard(page, { keyboard: PHONE_KEYBOARD, offsetTop: 120 });
    await onScreen('panned part of the way');
    await keyboard(page, {});
    await expect.poll(() => screenState(page)).toMatchObject({ scrollY: 0, top: 0, bottom: PHONE.height });
  });

  test('the seven views keep their whole labels on a 360 px phone', async ({ page, scenario }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await scenario.gotoPath(projectUrl());
    test.skip(!(await isCompact(page)), 'the phone view is the compact layout');
    await expect(views(page).getByRole('tab')).toHaveCount(7);
    const clipped = await views(page).evaluate((row) =>
      [...row.querySelectorAll<HTMLElement>('[role="tab"] > span:last-child')]
        .filter((label) => label.scrollWidth > label.clientWidth)
        .map((label) => label.textContent),
    );
    expect(clipped).toEqual([]);
  });

  test('a file scrolls by touch in Files, down to its last line and along its long lines', async ({
    page,
    scenario,
  }) => {
    // A short phone, so a 20-line file is taller than the view.
    await page.setViewportSize({ width: 412, height: 560 });
    await scenario.gotoPath(projectUrl());
    test.skip(!(await isCompact(page)), 'the phone view is the compact layout');
    await views(page).getByRole('tab', { name: phone.files }).click();
    const tree = page.getByRole('tree', { name: en.code.explorer.label });
    await tree.getByRole('treeitem', { name: 'src' }).click();
    await tree.getByRole('treeitem', { name: 'math.test.ts' }).click();
    const editor = page.getByRole('textbox', { name: 'Editor, src/math.test.ts' });
    await expect(editor).toBeVisible();
    const panel = page.getByRole('tabpanel');
    const state = () =>
      panel.evaluate((view) => {
        const scroller = view.querySelector<HTMLElement>('.cm-scroller');
        const lines = view.querySelectorAll<HTMLElement>('.cm-line');
        const box = scroller?.getBoundingClientRect();
        return {
          scrollTop: scroller?.scrollTop ?? -1,
          scrollLeft: scroller?.scrollLeft ?? -1,
          // A point inside what the scroller shows, near its bottom end, where a thumb starts an upward drag.
          x: (box?.left ?? 0) + (box?.width ?? 0) * 0.75,
          y: Math.min(box?.bottom ?? 0, view.getBoundingClientRect().bottom) - 30,
          lastBottom: Math.round(lines[lines.length - 1]?.getBoundingClientRect().bottom ?? 0),
          viewBottom: Math.round(view.getBoundingClientRect().bottom),
        };
      });
    const before = await state();
    // The premise: the file's last line starts out below the view.
    expect(before.lastBottom).toBeGreaterThan(before.viewBottom);
    await drag(page, before.x, before.y, { y: -250 });
    await expect.poll(async () => (await state()).scrollTop).toBeGreaterThan(0);
    const after = await state();
    expect(after.lastBottom).toBeLessThanOrEqual(after.viewBottom);
    await page.screenshot({ path: test.info().outputPath('phone-file-scrolled.png') });

    // Along a long line (tsconfig.json's compilerOptions is wider than the phone).
    await page.getByRole('button', { name: en.code.compact.backToFiles }).click();
    await tree.getByRole('treeitem', { name: 'tsconfig.json' }).click();
    const wide = page.getByRole('textbox', { name: 'Editor, tsconfig.json' });
    await expect(wide).toBeVisible();
    // From the right of what the scroller shows, on the long line (the text is wider than the screen).
    const shown = await panel.locator('.cm-scroller').boundingBox();
    const line = await wide.locator('.cm-line').nth(1).boundingBox();
    if (shown === null || line === null) throw new Error('the editor has no box');
    await drag(page, shown.x + shown.width - 30, line.y + line.height / 2, { x: -250 });
    await expect.poll(async () => (await state()).scrollLeft).toBeGreaterThan(0);
  });

  test('Session is a view: a new session, then back to the first one', async ({ page, scenario }) => {
    await scenario.gotoPath(projectUrl());
    test.skip(!(await isCompact(page)), 'the phone view is the compact layout');
    await expect(page.getByRole('textbox', { name: en.code.agent.composer.cuck })).toBeEnabled({ timeout: 15_000 });
    const sessions = en.code.agent.sessions;
    await views(page).getByRole('tab', { name: phone.session }).click();
    const picker = page.getByRole('combobox', { name: sessions.label });
    await expect(picker).toBeVisible();
    const first = await picker.inputValue();
    await page.getByRole('button', { name: sessions.new }).click();
    // The new session's chat shows.
    await expect(views(page).getByRole('tab', { name: phone.chat })).toHaveAttribute('aria-selected', 'true');
    await views(page).getByRole('tab', { name: phone.session }).click();
    await expect(picker).not.toHaveValue(first);
    await expect(picker.locator('option')).toHaveCount(2);
    await page.screenshot({ path: test.info().outputPath('phone-session.png') });
    await picker.selectOption(first);
    await expect(views(page).getByRole('tab', { name: phone.chat })).toHaveAttribute('aria-selected', 'true');
    await views(page).getByRole('tab', { name: phone.session }).click();
    await expect(picker).toHaveValue(first);
    // Rename and Close are here as on the desk.
    await expect(page.getByRole('button', { name: sessions.rename })).toBeVisible();
    await expect(page.getByRole('button', { name: en.code.agent.close.action })).toBeVisible();
  });
});

/**
 * The live preview frames the preview origin, which the page's CSP names where previews run (the LAN page's server
 * sends it; the hub build's is `frame-src 'self'`). The e2e build is served with none (`frame-src 'none'`), so this
 * test lifts the CSP to see the page itself render.
 */
test.describe('code on a phone: the live preview', { tag: '@skip-variants' }, () => {
  test.skip(!featureEnabled('code'), 'the code feature is disabled in config/features.ts');
  test.use({ bypassCSP: true });

  test('Preview is a view: the project’s page renders in it', async ({ page, scenario }) => {
    // The mock's preview capability serves `/pv/demo/c/token/` (src/mocks/previews.mock.ts): its page, here.
    await page.route('**/pv/demo/c/token/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>tiny-math</title><h1>Hello from the preview</h1>',
      }),
    );
    await scenario.gotoPath(projectUrl());
    test.skip(!(await isCompact(page)), 'the phone view is the compact layout');
    await views(page).getByRole('tab', { name: phone.preview }).click();
    const frame = page.getByTitle(fill(en.code.livePreview.frameTitle, { path: 'index.html' }));
    await expect(frame).toBeVisible({ timeout: 15_000 });
    await expect(
      page
        .frameLocator(`iframe[title="${fill(en.code.livePreview.frameTitle, { path: 'index.html' })}"]`)
        .getByRole('heading'),
    ).toHaveText('Hello from the preview');
    const box = await frame.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThan(200);
    await page.screenshot({ path: test.info().outputPath('phone-preview.png') });
  });
});
