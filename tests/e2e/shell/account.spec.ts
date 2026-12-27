/**
 * The signed-in user's picture and the settings dialog it opens, per project (desktop: the rail's foot; Pixel: the
 * page header). The dialog's open state is in the URL (`?settings`): opening from the app pushes an entry, so
 * Escape, Close and Back all close it; a deep link opens it over the page it names; the old `/settings` address
 * redirects to the home page with the dialog open. Focus goes into the dialog and back to the picture.
 */
import { paths, SETTINGS_PARAM } from '../../../src/app/route-paths.ts';
import { MOCK_SESSION } from '../../../src/mocks/auth.mock.ts';
import { expect, test } from '../fixtures.ts';
import { COMPACT_NAV_MAX_TABS } from '../../../config/features.ts';
import {
  en,
  fill,
  isCompact,
  NAV_TITLES,
  openSettings,
  profileControl,
  RAIL_TOOLS,
  pageHeading,
  SAMPLE_HEADING,
  SAMPLE_PAGE,
  SAMPLE_PAGES,
  SETTINGS_QUERY,
  settingsDialog,
} from './support.ts';

// The one local person the app acts as (L.11: no profile, the session's user).
const profile = MOCK_SESSION.user;
const settingsOpen = (url: string): boolean => new URL(url).searchParams.has(SETTINGS_PARAM);
/** Another page than SAMPLE_PAGE when one is enabled (the dialog belongs to whichever page it opened over). */
const OTHER_PAGE = SAMPLE_PAGES[1] ?? SAMPLE_PAGE;

test.describe('profile picture', () => {
  test('sits at the rail foot (medium/expanded) or the header end (compact), named for the user', async ({
    page,
    scenario,
  }) => {
    await scenario.goto(SAMPLE_PAGE);
    const control = profileControl(page);
    await expect(control).toHaveCount(1);
    await expect(control).toHaveAccessibleName(fill(en.shell.account.openNamed, { name: profile.displayName }));
    // It opens the account menu (A2.40): Settings, and on the rail the secondary destinations.
    await expect(control).toHaveAttribute('aria-haspopup', 'menu');
    await expect(control).toHaveAttribute('aria-expanded', 'false');
    const nav = page.getByRole('navigation', { name: en.shell.primaryNav });
    if (await isCompact(page)) {
      await expect(control).toHaveAttribute('data-ui', 'avatar-button');
      await expect(page.locator('main header').locator('[data-ui="avatar-button"]')).toHaveCount(1);
      // The bottom tabs keep the destinations only: the picture is not a tab. (With more features than fit, the
      // rest sit under a "More" tab, the bar's one NavAction: tests/unit/shell/nav-overflow.test.tsx.)
      const overflow = NAV_TITLES.length > COMPACT_NAV_MAX_TABS;
      if (!overflow) await expect(nav.getByRole('link')).toHaveText(NAV_TITLES);
      await expect(nav.locator('[data-ui="avatar-button"]')).toHaveCount(0);
      await expect(nav.locator('[data-ui="nav-action"]')).toHaveCount(overflow ? 1 : 0);
    } else {
      await expect(control).toHaveAttribute('data-ui', 'nav-action');
      // The picture, plus the rail's tool (search) when its capability is on.
      await expect(nav.locator('[data-ui="nav-action"]')).toHaveCount(1 + RAIL_TOOLS);
      await expect(control).toContainText(en.shell.account.navLabel);
    }
    // Settings is not a destination any more.
    await expect(nav.getByRole('link', { name: en.shell.routes.settings })).toHaveCount(0);
  });

  test('shows the local person’s initials, never a picture', async ({ page, scenario }) => {
    // L.11: no profile and no avatar upload, so the control draws the local person's initials (first and last word).
    await scenario.goto(SAMPLE_PAGE);
    const words = profile.displayName.trim().split(/\s+/u);
    const initials = [words[0], words.length > 1 ? words.at(-1) : undefined]
      .map((word) => (word === undefined ? '' : (Array.from(word)[0] ?? '')))
      .join('');
    await expect(profileControl(page).locator('[data-ui="avatar"]')).toHaveText(initials);
    await expect(profileControl(page).locator('img')).toHaveCount(0);
  });
});

test.describe('settings dialog', () => {
  test('the picture’s account menu opens it and pushes ?settings; Escape closes it and focus returns to the picture', async ({
    page,
    scenario,
    focus,
  }) => {
    await scenario.goto(SAMPLE_PAGE);
    const control = profileControl(page);
    await control.focus();
    const dialog = await focus.neverOnBody(async () => {
      // The account menu (A2.40): Settings is its last item, End reaches it.
      await page.keyboard.press('Enter');
      const menu = page.getByRole('menu');
      await expect(menu).toBeVisible();
      // Keys reach the menu only once opening has moved focus into it. A key pressed before that goes to the
      // trigger, which ignores End: the race gallery.spec.ts names for the model picker (webkit on a loaded rig).
      await expect.poll(() => menu.evaluate((element) => element.contains(document.activeElement))).toBe(true);
      await page.keyboard.press('End');
      await expect(page.getByRole('menuitem', { name: en.shell.account.settings })).toBeFocused();
      await page.keyboard.press('Enter');
      const opened = settingsDialog(page);
      await expect(opened).toBeVisible();
      return opened;
    });
    expect(settingsOpen(page.url())).toBe(true);
    expect(new URL(page.url()).pathname).toBe(paths.route(SAMPLE_PAGE));
    // Focus moved into the dialog (L.11: no profile header at its top, the app is one local person).
    await expect.poll(() => dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);

    await focus.neverOnBody(async () => {
      await page.keyboard.press('Escape');
      await expect(settingsDialog(page)).toHaveCount(0);
    });
    await expect.poll(() => settingsOpen(page.url())).toBe(false);
    await expect(control).toBeFocused();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(SAMPLE_HEADING);
  });

  test('the Close button closes it, popping the entry it pushed', async ({ page, scenario }) => {
    await scenario.goto(SAMPLE_PAGE);
    const before = await page.evaluate(() => history.length);
    const dialog = await openSettings(page);
    await dialog.getByRole('button', { name: en.ui.dialog.close }).click();
    await expect(settingsDialog(page)).toHaveCount(0);
    await expect.poll(() => settingsOpen(page.url())).toBe(false);
    // Opening pushed one entry; closing went back over it (Forward would reopen it, like any overlay).
    expect(await page.evaluate(() => history.length)).toBe(before + 1);
    await expect(profileControl(page)).toBeFocused();
  });

  test('browser Back closes it and stays on the page', async ({ page, scenario }) => {
    await scenario.goto(OTHER_PAGE);
    await openSettings(page);
    await page.goBack();
    await expect(settingsDialog(page)).toHaveCount(0);
    expect(settingsOpen(page.url())).toBe(false);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(pageHeading(OTHER_PAGE));
  });

  test('a deep link opens it over the page it names; closing drops the param in place', async ({ page, scenario }) => {
    await scenario.goto(OTHER_PAGE, null, SETTINGS_QUERY);
    await expect(settingsDialog(page)).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, includeHidden: true })).toHaveText(pageHeading(OTHER_PAGE));
    await page.keyboard.press('Escape');
    await expect(settingsDialog(page)).toHaveCount(0);
    // Nothing was pushed to go back over: the URL is replaced without the param, on the same page.
    await expect.poll(() => settingsOpen(page.url())).toBe(false);
    expect(new URL(page.url()).pathname).toBe(paths.route(OTHER_PAGE));
  });

  test('the old /settings address opens it over the home page', async ({ page, scenario }) => {
    await scenario.goto('settings');
    await expect(settingsDialog(page)).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(paths.home());
    expect(settingsOpen(page.url())).toBe(true);
  });
});
