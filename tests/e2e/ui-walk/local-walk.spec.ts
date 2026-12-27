/**
 * The A2.40 re-walk after the strip (L.11–L.13: the app is local only, one person, no sign-in): every page the
 * primary nav offers, the account menu and the settings dialog, at desktop 1440×900 (light) and phone 390×844
 * (dark), against the mock backend. Off unless `UI_WALK=1`; shots go to docs/design/ui-walk/local, and
 * docs/design/ui-walk/local/wording-<size>.json lists the server-mode words each screen still shows (organisations,
 * sign-in, members…), for the copy pass.
 *
 *   UI_WALK=1 pnpm exec playwright test tests/e2e/ui-walk/local-walk.spec.ts --project=chromium
 *
 * It fails when a screen shows a removed group's door (the app's own sign-in, sign-up or sign-out, the admin console, the
 * developers tab, organisation switching, two-factor), a page renders no heading or the error state, or the app logs
 * a console error.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../fixtures.ts';
import { NAV_ORDER, profileControl, settingsDialog } from '../shell/support.ts';

const OUT = path.resolve(import.meta.dirname, '../../../docs/design/ui-walk/local');
const SIZES = [
  { name: 'desktop', width: 1440, height: 900, theme: 'light' },
  { name: 'phone', width: 390, height: 844, theme: 'dark' },
] as const;

/** A removed group's door: never on any screen of the local app. */
const DOORS: readonly RegExp[] = [
  // (Claude Code accounts keep their own "Sign in": that is Anthropic's sign-in, A4e.5, not the app's.)
  /\bsign out\b/i,
  /\bsign up\b/i,
  /\bsign in to (?:cuck|your account|the app)\b/i,
  /\bforgot (?:your )?password\b/i,
  /\bcreate (?:an|your) account\b/i,
  /\blog (?:in|out)\b/i,
  /\badmin console\b/i,
  /\bswitch organi[sz]ation\b/i,
  /\btwo-factor\b/i,
  /\bpasskeys?\b/i,
  /\bdelete (?:my|your) account\b/i,
];

/** Server-mode wording a one-person app should not need (reported, not failed: the copy pass's list). */
const WORDING: readonly RegExp[] = [
  /\borgani[sz]ations?(?:’s)?\b/gi,
  /\bserver admins?\b/gi,
  /\bthis server\b/gi,
  /\bmembers?\b/gi,
  /\binvit(?:e|ed|es|ation|ations)\b/gi,
  /\bteammates?\b/gi,
];

interface Finding {
  readonly screen: string;
  readonly words: readonly string[];
}

async function textOf(locator: Locator): Promise<string> {
  return (await locator.innerText().catch(() => '')).replace(/\s+/g, ' ');
}

function wordsIn(text: string): string[] {
  return [...new Set(WORDING.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[0].toLowerCase())))];
}

async function setTheme(page: Page, value: 'light' | 'dark'): Promise<void> {
  await page.emulateMedia({ colorScheme: value });
  await page.evaluate((v) => {
    document.documentElement.dataset['theme'] = v;
  }, value);
}

test.describe('local re-walk', () => {
  test.skip(process.env['UI_WALK'] !== '1', 'UI_WALK=1 takes the walk');
  test.describe.configure({ timeout: 300_000 });
  mkdirSync(OUT, { recursive: true });

  for (const size of SIZES) {
    test(`${size.name} ${size.theme}`, async ({ page, scenario, consoleErrors }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      const findings: Finding[] = [];
      const doors: string[] = [];
      const look = async (screen: string, scope: Locator): Promise<void> => {
        await setTheme(page, size.theme);
        await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(OUT, `${screen}-${size.name}-${size.theme}.png`) });
        const text = await textOf(scope);
        for (const door of DOORS) if (door.test(text)) doors.push(`${screen}: ${door.source}`);
        const words = wordsIn(text);
        if (words.length > 0) findings.push({ screen, words });
      };

      for (const id of NAV_ORDER) {
        await scenario.goto(id, 'populated');
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
        await expect(page.locator('[data-state="error"]')).toHaveCount(0);
        await page.waitForTimeout(800);
        await look(id, page.locator('body'));
      }

      await expect(profileControl(page)).toHaveCount(1);
      await profileControl(page).click();
      const menu = page.getByRole('menu').filter({ visible: true }).first();
      await expect(menu).toBeVisible();
      await look('account-menu', menu);
      await page.keyboard.press('Escape');

      await profileControl(page).click();
      await page.getByRole('menuitem', { name: /settings/i }).click();
      const dialog = settingsDialog(page);
      await expect(dialog).toBeVisible();
      await page.waitForTimeout(1500);
      // The dialog scrolls: one shot per screenful, the whole text scanned once.
      const scrollTo = (y: number): Promise<number> =>
        dialog.evaluate((root, top) => {
          const all = [root, ...root.querySelectorAll('*')];
          const node =
            all.find(
              (each) => each.scrollHeight > each.clientHeight + 4 && getComputedStyle(each).overflowY !== 'visible',
            ) ?? root;
          node.scrollTop = top;
          return node.scrollHeight;
        }, y);
      const height = await scrollTo(0);
      const step = Math.max(1, size.height - 200);
      for (let top = 0, shot = 0; top < height && shot < 12; top += step, shot += 1) {
        await scrollTo(top);
        await setTheme(page, size.theme);
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(OUT, `settings-${String(shot)}-${size.name}-${size.theme}.png`) });
      }
      const text = await textOf(dialog);
      for (const door of DOORS) if (door.test(text)) doors.push(`settings: ${door.source}`);
      const words = wordsIn(text);
      if (words.length > 0) findings.push({ screen: 'settings', words });

      writeFileSync(
        path.join(OUT, `wording-${size.name}.json`),
        `${JSON.stringify({ pages: NAV_ORDER, findings, doors }, null, 2)}\n`,
      );
      expect(doors).toEqual([]);
      expect(await consoleErrors.list()).toEqual([]);
    });
  }
});
