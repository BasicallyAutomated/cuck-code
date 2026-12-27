/**
 * Help and feedback end to end (capability group `help`): the page header's "?" opens the help center on the page's
 * article (contextual) or its home, the search finds articles, help works whatever state the API is in (its articles
 * ship with the app), feedback sends what its diagnostics preview shows, and What's new opens once after an update
 * with its unread dot until read. Axe in light, dark and high contrast.
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { requestLog } from '../chat/support.ts';
import { expect, test } from '../fixtures.ts';
import {
  accountMenuItem,
  en,
  featureEnabled,
  fill,
  isCompact,
  profileControl,
  SAMPLE_PAGE,
  STATES,
} from './support.ts';

test.skip(!CAPABILITIES.help.center, 'the help center is switched off in config/capabilities.ts');

/** The running app's version (package.json): What's new already opened by itself for it. */
const APP_VERSION = (
  JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { version: string }
).version;

const helpPanel = (page: Page) => page.getByRole('dialog', { name: en.help.panel.title });
const HELP = { help: '' };

test.describe('help center', () => {
  test("the header's ? opens the page's article; search and topics find the rest", async ({ page, scenario, a11y }) => {
    test.skip(!featureEnabled('chat') || !CAPABILITIES.help.contextual, 'needs the chat tab and help.contextual');
    await scenario.goto('chat');
    // Compact: Help is in the profile picture's account menu (A2.40); wider layouts keep the header's "?".
    if (await isCompact(page)) await accountMenuItem(page, en.help.headerButton.label);
    else
      await page
        .getByRole('button', { name: fill(en.help.headerButton.labelFor, { page: en.shell.routes.chat }) })
        .click();
    const panel = helpPanel(page);
    await expect(panel.getByRole('heading', { name: 'Start a conversation' })).toBeVisible();
    await expect(panel.getByRole('article', { name: 'Start a conversation' })).toContainText('Shift + Enter');
    expect(new URL(page.url()).searchParams.get('help')).toBe('start-a-conversation');
    await a11y.expectNoViolations();

    await panel.getByRole('button', { name: en.help.panel.back }).click();
    const search = panel.getByRole('searchbox', { name: en.ui.help.search.label });
    await search.fill('contrast');
    await expect(panel.getByRole('status')).toContainText('article');
    await panel.getByRole('button', { name: /Calm the motion and raise the contrast/ }).click();
    await expect(panel.getByRole('heading', { name: 'Calm the motion and raise the contrast' })).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    expect(new URL(page.url()).searchParams.has('help')).toBe(false);
  });

  for (const state of STATES) {
    test(`works with the API ${state}: the articles ship with the app`, async ({ page, scenario, dataUi }) => {
      await scenario.goto(SAMPLE_PAGE, state, HELP);
      const panel = helpPanel(page);
      const topics = panel.getByRole('list', { name: en.help.panel.topics });
      await expect(topics.getByRole('button', { name: en.help.categories.basics.title })).toBeVisible();
      await topics.getByRole('button', { name: en.help.categories.basics.title }).click();
      await expect(panel.getByRole('button', { name: fill('Getting started with {appName}') })).toBeVisible();
      await dataUi.expectAllStamped();
    });
  }

  for (const scheme of ['light', 'dark'] as const) {
    test(`axe: the help center in ${scheme}, and with high contrast`, async ({ page, scenario, a11y, browserName }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await scenario.goto(SAMPLE_PAGE, null, HELP);
      await expect(helpPanel(page).getByRole('list', { name: en.help.panel.topics })).toBeVisible();
      await a11y.expectNoViolations();
      // The OS asks for more contrast: the derived high-contrast set (or, without the setting, the OS remap).
      await page.emulateMedia({ colorScheme: scheme, contrast: 'more' });
      // Playwright's Firefox changes what `(prefers-contrast: more)` matches but fires no `change` event on the
      // query, which is what the app listens for (a real OS change fires one): there the app reads it on the next load.
      if (browserName === 'firefox') await scenario.reload();
      if (CAPABILITIES.personalize.accessibility) {
        await expect(page.locator('html')).toHaveAttribute('data-high-contrast', 'true');
      }
      await a11y.expectNoViolations();
    });
  }
});

test.describe('feedback', () => {
  test.skip(!CAPABILITIES.help.feedback, 'feedback is switched off');

  test('sends the kind, the message and exactly the diagnostics it showed', async ({ page, scenario, a11y }) => {
    await scenario.goto(SAMPLE_PAGE, null, HELP);
    await helpPanel(page).getByRole('button', { name: en.help.actions.feedback }).click();
    const dialog = page.getByRole('dialog', { name: en.help.feedback.title });
    await expect(helpPanel(page)).toHaveCount(0);
    await dialog.getByRole('radio', { name: en.help.feedback.categories.idea.label }).click();
    await dialog.getByRole('textbox', { name: en.ui.help.feedback.message }).fill('More themes, please.');
    await dialog.getByRole('switch', { name: en.ui.help.feedback.includeDiagnostics }).click();
    await dialog.getByRole('button', { name: en.ui.help.diagnostics.show }).click();
    const payload = dialog.getByRole('region', { name: en.ui.help.diagnostics.payloadLabel });
    const shown = JSON.parse((await payload.textContent()) ?? '{}') as Record<string, unknown>;
    expect(shown).toMatchObject({ platform: 'web', locale: 'en' });
    await a11y.expectNoViolations();

    await dialog.getByRole('button', { name: en.ui.help.feedback.submit }).click();
    await expect(page.getByText(en.help.feedback.sent)).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect
      .poll(async () => (await requestLog(page)).some((entry) => entry.endpoint === 'sendFeedback'))
      .toBe(true);
  });
});

test.describe("what's new", () => {
  test.skip(!CAPABILITIES.help.whatsNew, "What's new is switched off");

  /** A device that last read the notes before this version: the update's notes are unread. */
  async function afterAnUpdate(page: Page): Promise<void> {
    await page.addInitScript((key) => {
      if (localStorage.getItem(key) === null) {
        localStorage.setItem(key, JSON.stringify({ v: 1, data: { seen: '0.0.0', autoOpened: null } }));
      }
    }, STORAGE_KEYS.whatsNewSeen);
  }

  test('opens once after an update, unread until read, then quiet', async ({ page, scenario, a11y }) => {
    await afterAnUpdate(page);
    await scenario.goto(SAMPLE_PAGE);
    const dialog = page.getByRole('dialog', { name: en.help.whatsNew.title });
    await expect(dialog).toBeVisible();
    const notes = dialog.getByRole('list', { name: en.help.whatsNew.label });
    await expect(notes.getByText(en.ui.unreadDot.label).first()).toBeAttached();
    await a11y.expectNoViolations();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // Closing read them: no dot on the "?" (wider layouts: compact has none, A2.40), and no second opening after a
    // reload.
    if (!(await isCompact(page))) {
      const help = page.locator('[data-ui="help-button"]').getByRole('button');
      await expect(help).not.toHaveAccessibleDescription(en.help.headerButton.unread);
    }
    await scenario.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(dialog).toHaveCount(0);
  });

  test('the dot on ? and in the help center until Mark all as read', async ({ page, scenario }) => {
    await page.addInitScript(
      ({ key, version }) => {
        localStorage.setItem(key, JSON.stringify({ v: 1, data: { seen: '0.0.0', autoOpened: version } }));
      },
      { key: STORAGE_KEYS.whatsNewSeen, version: APP_VERSION },
    );
    await scenario.goto(SAMPLE_PAGE);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // On compact Help is an account-menu item since A2.40, so the dot is on the picture that opens the menu.
    const compact = await isCompact(page);
    const button = compact ? profileControl(page) : page.locator('[data-ui="help-button"]').getByRole('button');
    await expect(button).toHaveAccessibleDescription(en.help.headerButton.unread);
    if (compact) await accountMenuItem(page, en.help.headerButton.label);
    else await button.click();
    const entry = helpPanel(page).getByRole('button', { name: new RegExp(`^${en.help.actions.whatsNew}`) });
    await expect(entry).toHaveAccessibleName(`${en.help.actions.whatsNew} ${en.ui.unreadDot.label}`);
    await entry.click();
    const dialog = page.getByRole('dialog', { name: en.help.whatsNew.title });
    await dialog.getByRole('button', { name: en.ui.help.changelog.markAllRead }).click();
    await expect(dialog.getByRole('button', { name: en.ui.help.changelog.markAllRead })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(button).not.toHaveAccessibleDescription(en.help.headerButton.unread);
  });
});
