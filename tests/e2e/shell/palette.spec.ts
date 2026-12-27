/**
 * The ⌘K command palette and the keyboard-shortcuts help (capability `commandPalette`), keyboard only: Mod+K opens
 * the palette over any page with the search field focused; typing filters; Enter runs the highlighted command;
 * Escape closes it and focus returns; a search finds conversations; "?" opens the help listing the shortcuts. Axe and
 * the data-ui check on both dialogs. On phones the header's search control opens the same palette.
 */
import { paths, SETTINGS_PARAM } from '../../../src/app/route-paths.ts';
import { importedSessionId } from '../../../src/mocks/chat.mock.ts';
import { expect, test } from '../fixtures.ts';
import { accountMenuItem, en, isCompact, SAMPLE_PAGE, settingsDialog } from './support.ts';

const palette = (page: import('@playwright/test').Page) => page.getByRole('dialog', { name: en.shell.palette.label });

test.describe('command palette', () => {
  test('Mod+K opens it; typing and Enter run a command; all from the keyboard', async ({
    page,
    scenario,
    shortcuts,
    a11y,
    dataUi,
  }) => {
    await scenario.goto(SAMPLE_PAGE);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await shortcuts.press('Mod+K');
    const dialog = palette(page);
    await expect(dialog).toBeVisible();
    const search = dialog.getByRole('combobox', { name: en.shell.palette.label });
    await expect(search).toBeFocused();
    await expect(dialog.getByText(en.shell.palette.groups.goTo, { exact: true })).toBeVisible();
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();

    await page.keyboard.type('open settings');
    await expect(dialog.getByRole('option', { name: en.shell.palette.actions.settings })).toHaveAttribute(
      'data-highlighted',
      '',
    );
    await page.keyboard.press('Enter');
    await expect(palette(page)).toHaveCount(0);
    await expect(settingsDialog(page)).toBeVisible();
    expect(new URL(page.url()).searchParams.has(SETTINGS_PARAM)).toBe(true);
  });

  test('a search finds conversations; Enter opens one', async ({ page, scenario, shortcuts }) => {
    await scenario.goto(SAMPLE_PAGE);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // Compact: Search is in the profile picture's account menu (A2.40).
    if (await isCompact(page)) await accountMenuItem(page, en.shell.palette.navLabel);
    else await shortcuts.press('Mod+K');
    const dialog = palette(page);
    await expect(dialog).toBeVisible();
    // Typed once the search field has focus (it takes it as the dialog opens; keys sent before that go nowhere).
    await expect(dialog.getByRole('combobox', { name: en.shell.palette.label })).toBeFocused();
    await page.keyboard.type('markdown');
    await expect(dialog.getByText(en.shell.palette.sources.conversations, { exact: true })).toBeVisible();
    const option = dialog.getByRole('option', { name: /Markdown formatting tour/ });
    await expect(option).toBeVisible();
    // The best match is highlighted (Enter runs it) once the list has settled.
    await expect(option).toHaveAttribute('data-highlighted', '');
    await page.keyboard.press('Enter');
    // The fixture chat is imported: its result opens the session (the one chat's surface).
    await expect(page).toHaveURL(new RegExp(`${paths.conversation(importedSessionId('conv-formatting'))}$`));
    await expect(page.getByRole('feed', { name: en.code.agent.transcript })).toBeVisible();
  });

  test('Escape closes it and focus returns to where it was', async ({ page, scenario, shortcuts }) => {
    await scenario.goto(SAMPLE_PAGE);
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toBeVisible();
    await heading.focus();
    await shortcuts.press('Mod+K');
    await expect(palette(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(palette(page)).toHaveCount(0);
    await expect(heading).toBeFocused();
  });

  test('"?" opens the keyboard-shortcuts help listing the registry', async ({ page, scenario, a11y, dataUi }) => {
    await scenario.goto(SAMPLE_PAGE);
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toBeVisible();
    await heading.focus();
    await page.keyboard.press('Shift+Slash');
    const help = page.getByRole('dialog', { name: en.shell.shortcuts.title });
    await expect(help).toBeVisible();
    await expect(help.getByText(en.shell.shortcuts.names.palette)).toBeVisible();
    await expect(help.getByText(en.shell.shortcuts.names.help)).toBeVisible();
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();
  });
});
