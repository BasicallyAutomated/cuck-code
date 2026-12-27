/**
 * /__gallery's Brand sections (dev and e2e builds only). Brand-independent: every expectation comes from the brand the
 * build was made with or from `pnpm brand:check` itself, so the rebrand run passes too.
 *  - no drift: the contrast figures the sections show are the ones `brand:check` prints, for its tightest pairs;
 *  - live: a colour changed in the tuning panel (`?tune`) shows in the colour sections at once, which say that the
 *    tuned brand is showing, and the active brand file is named.
 *  - axe and the data-ui check, section by section in both themes (the whole-page scan in gallery.spec.ts leaves
 *    them out), and with the contrast lists open.
 * Their screenshots are in gallery.spec.ts with every other section.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import type { ColorRole } from '../../../brand/types.ts';
import { GALLERY_TUNE_PARAM } from '../../../src/app/route-paths.ts';
import { gallery as copy } from '../../../src/copy/en/gallery.ts';
import { ui as uiCopy } from '../../../src/copy/en/ui.ts';
import { COLOR_GROUPS, COLOR_SECTIONS, colorToken } from '../../../src/features/dev-gallery/brand-data.ts';
import { COLOR_ROLES } from '../../../tools/vite-plugin-brand/roles.ts';
import { brandFile } from '../brand.ts';
import { expect, test, type ScenarioFixture } from '../fixtures.ts';
import { openGallery } from './open.ts';

const SKIP_VARIANTS = { tag: '@skip-variants' };
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

interface CheckedPair {
  readonly scheme: 'light' | 'dark';
  readonly fg: ColorRole;
  readonly bg: string;
  /** As brand:check prints it (two decimals). */
  readonly ratio: string;
  readonly min: string;
}

/**
 * The pairs `pnpm brand:check` lists (its tightest, or its failures), parsed from its own output:
 * `  ok   light fgSubtle on messageUser:active     4.52:1 (min 4.5, text)`. Only colour-role inks (the colour
 * sections' cards); a non-zero exit (generated files out of date for a fixture brand) still prints the table.
 */
function brandCheckPairs(): CheckedPair[] {
  const run = spawnSync(process.execPath, ['scripts/brand-sync.ts', '--check', '--skip-icons', '--brand', brandFile], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const line = /^\s+(?:ok|FAIL)\s+(light|dark)\s+(\S+) on (\S+)\s+([\d.]+):1 \(min ([\d.]+),/;
  return run.stdout.split('\n').flatMap((text) => {
    const match = line.exec(text);
    if (!match) return [];
    const [, scheme, fg, bg, ratio, min] = match;
    if (!(COLOR_ROLES as readonly string[]).includes(fg ?? '')) return [];
    return [
      { scheme: scheme as 'light' | 'dark', fg: fg as ColorRole, bg: bg ?? '', ratio: ratio ?? '', min: min ?? '' },
    ];
  });
}

/** The gallery section whose cards show `role` (COLOR_SECTIONS, the registry the sections render from). */
function sectionOf(role: ColorRole): string {
  const group = COLOR_GROUPS.find((entry) => (entry.roles as readonly ColorRole[]).includes(role));
  const section = Object.entries(COLOR_SECTIONS).find(([, groups]) =>
    (groups as readonly string[]).includes(group?.id ?? ''),
  );
  if (!section) throw new Error(`no section shows ${role}`);
  return section[0];
}

async function openSection(page: Page, scenario: ScenarioFixture, section: string, tune = false): Promise<void> {
  await openGallery(page, scenario, section, tune ? { [GALLERY_TUNE_PARAM]: '' } : {});
}

/** A catalog string with `{name}` holes as a whole-text pattern (holes match anything). */
const pattern = (text: string): RegExp =>
  new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{\w+\\\}/g, '.+')}$`);

/** `data-gallery-section` values of the Brand sections (their screenshots: SECTIONS in gallery.spec.ts). */
const BRAND_SECTIONS = [
  ...Object.keys(COLOR_SECTIONS),
  'brand-palettes',
  'brand-type',
  'brand-shape',
  'brand-motion',
  'brand-logo',
] as const;

// The whole-page scan in gallery.spec.ts leaves these sections out: each is scanned here, alone, in both themes.
for (const theme of ['light', 'dark'] as const) {
  test.describe(`gallery: Brand sections (${theme})`, () => {
    test.use({ colorScheme: theme });
    for (const section of BRAND_SECTIONS) {
      test(`${section}: axe finds no violations and every button/svg is a library element`, async ({
        page,
        scenario,
        a11y,
        dataUi,
      }) => {
        await openSection(page, scenario, section);
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await a11y.expectNoViolations({ include: [`[data-gallery-section="${section}"]`] });
        await dataUi.expectAllStamped();
      });
    }
  });
}

test.describe('gallery: Brand sections', () => {
  test('show the contrast figures pnpm brand:check prints (no drift)', SKIP_VARIANTS, async ({ page, scenario }) => {
    const pairs = brandCheckPairs().slice(0, 3);
    expect(pairs.length).toBeGreaterThan(0);
    for (const pair of pairs) {
      const section = sectionOf(pair.fg);
      await openSection(page, scenario, section);
      const sample = page
        .locator(`[data-gallery-section="${section}"] [data-ui="token-card"][data-token="${colorToken(pair.fg)}"]`)
        .locator(`[data-scheme="${pair.scheme}"]`);
      await sample.getByRole('button', { name: pattern(uiCopy.colorSample.show.other) }).click();
      const row = sample.locator(`li[data-fg="${pair.fg}"][data-bg="${pair.bg}"]`);
      const verdict = Number(pair.ratio) >= Number(pair.min) ? uiCopy.contrastBadge.pass : uiCopy.contrastBadge.fail;
      await expect(row).toContainText(verdict.replace('{ratio}', pair.ratio).replace('{min}', pair.min));
    }
  });

  for (const theme of ['light', 'dark'] as const) {
    test(
      `open contrast lists pass axe in both schemes, keyboard only (${theme})`,
      SKIP_VARIANTS,
      async ({ page, scenario, a11y }) => {
        await page.emulateMedia({ colorScheme: theme });
        await openSection(page, scenario, 'brand-colors');
        const card = page.locator(`[data-ui="token-card"][data-token="${colorToken('fgSubtle')}"]`);
        for (const scheme of ['light', 'dark'] as const) {
          const toggle = card
            .locator(`[data-scheme="${scheme}"]`)
            .getByRole('button', { name: pattern(uiCopy.colorSample.show.other) });
          await toggle.focus();
          await page.keyboard.press('Enter');
          await expect(card.locator(`[data-scheme="${scheme}"] li`).first()).toBeVisible();
        }
        await a11y.expectNoViolations({ include: ['[data-gallery-section="brand-colors"]'] });
      },
    );
  }

  test('follow the tuning panel live and name the brand file', SKIP_VARIANTS, async ({ page, scenario }) => {
    await openSection(page, scenario, 'brand-colors', true);
    const section = page.locator('[data-gallery-section="brand-colors"]');
    await expect(section.getByText(copy.brand.active.tuned)).toHaveCount(0);
    await expect(section.getByText(pattern(copy.brand.active.title))).toBeVisible();

    // The page background becomes the ink's colour (any valid colour would do; this one is the brand's own).
    const panel = page.getByRole('dialog', { name: copy.tune.title });
    await expect(panel).toBeVisible();
    const ink = (await panel.getByLabel(copy.tune.roles.fg, { exact: true }).inputValue()).toLowerCase();
    await panel.getByLabel(copy.tune.roles.bg, { exact: true }).fill(ink);

    const light = section.locator(`[data-token="${colorToken('bg')}"] [data-scheme="light"]`);
    await expect(light.getByText(ink, { exact: true })).toBeVisible();
    await expect(section.getByText(copy.brand.active.tuned)).toBeVisible();

    await page.getByRole('button', { name: copy.tune.save.reset }).click();
    await expect(light.getByText(ink, { exact: true })).toHaveCount(0);
    await expect(section.getByText(copy.brand.active.tuned)).toHaveCount(0);
  });
});
