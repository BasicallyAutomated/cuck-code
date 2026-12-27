/**
 * /__gallery — the UI library's e2e target (dev/e2e builds only):
 *  - axe (WCAG A/AA tag set) finds nothing and every button / [role=button] / svg is a library element
 *    (`data-ui`), in light and dark, closed and with each overlay open;
 *  - one token consumed by the Pressable stylesheet, overridden on :root, restyles EVERY button-like
 *    element ("update the central button and all buttons update"), and the library's styles actually win
 *    the cascade in the built bundle (filled buttons keep their own ink over the reset);
 *  - the theme toggle drives html[data-theme];
 *  - brand tokens actually reach what they promise to (code font, focus ring on programmatic focus targets,
 *    popup motion, drawer layer), forced colors never paint text in its backplate color, and layout holds
 *    at 320×256 and at 200% text on a phone;
 *  - per-section screenshots are the visual-regression baseline (Chromium desktop only).
 * The axe scan is sharded by section (`?section=`, one test each): one scan of the doubled library took 30–40 s and
 * timed out on a loaded machine. The screenshots (one test per section already) still render the whole page, as their
 * baselines were rendered, and so do the tests about the whole page (the token flip over every button, forced colors,
 * layout at 200% text, document scrolling).
 */
import type { Locator, Page } from '@playwright/test';
import { gallery as copy } from '../../../src/copy/en/gallery.ts';
import { ui as uiCopy } from '../../../src/copy/en/ui.ts';
import { expect, test } from '../fixtures.ts';
import { CANNOT_DRAW, canDrawWebGL } from '../webgl.ts';
import { openGallery } from './open.ts';

/** `data-gallery-section` values, in page order (src/features/dev-gallery). */
const SECTIONS = [
  'actions',
  'composer',
  'navigation',
  'typography',
  'content',
  'icons',
  'illustrations',
  'states',
  'forms',
  'inputs',
  'overlays',
  'feedback',
  'overlays-navigation',
  'lists',
  'code',
  'dashboards',
  'widgets',
  'account',
  'layout',
  'settings',
  'chat-kit',
  'data-feedback',
  'assistant-parts',
  'essentials',
  'files-people',
  'color',
  'editor',
  'schedule',
  'chat-canvas',
  'voice-mode',
  'calls',
  'image-studio',
  'image-editing',
  'mascot',
  'collaboration',
  'cards',
  'billing',
  'platform',
  'apps',
  'brand-colors',
  'brand-accents',
  'brand-tones',
  'brand-ui-colors',
  'brand-palettes',
  'brand-type',
  'brand-shape',
  'brand-motion',
  'brand-logo',
  'agents',
  'help',
  'personalize',
  'security',
  'privacy',
  'moderation',
  'reach',
  'access',
  'coding-editor',
  'coding-terminal',
  'coding-files',
  'coding-chrome',
  'coding-parts',
  'coding-workspace',
  'rich-text',
  'export',
  'finance',
  'developers',
  'plugins',
  'three-d',
  'overlay-playground',
  'approvals',
  // @gen:gallery-sections
] as const;

const THEMES = ['light', 'dark'] as const;

/** Every element the Pressable/ListboxOption stylesheet paints. */
const BUTTON_LIKE = 'button, [role="button"], [role="option"]';

/**
 * Waits until no popup is mid-transition: axe would otherwise measure a half-faded tooltip or popup, whose
 * colors are blended with what is behind it. Base UI drops `data-starting-style` when the enter transition
 * STARTS, so the attribute alone is not enough — the running transitions must finish too (finite ones
 * only: spinners and skeleton shimmer run forever).
 */
async function settlePopups(page: Page): Promise<void> {
  await expect(page.locator('[data-starting-style], [data-ending-style]')).toHaveCount(0);
  await page.evaluate(async () => {
    const running = document
      .getAnimations()
      .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime ?? Infinity));
    await Promise.all(running.map((animation) => animation.finished.catch(() => undefined)));
  });
}

/**
 * What `property: var(token)` computes to on a fixed-position probe: the token resolved the way the engine
 * resolves it for real elements (colors as rgb(), lengths as px, z-index as an integer).
 */
function resolveToken(page: Page, property: string, token: string): Promise<string> {
  return page.evaluate(
    ([name, value]) => {
      const probe = document.createElement('div');
      probe.style.position = 'fixed';
      probe.style.setProperty(name, `var(${value})`);
      document.body.append(probe);
      const resolved = getComputedStyle(probe).getPropertyValue(name);
      probe.remove();
      return resolved;
    },
    [property, token] as const,
  );
}

for (const theme of THEMES) {
  test.describe(`gallery (${theme})`, () => {
    test.use({ colorScheme: theme });

    // One scan per section (the gallery renders only it, with the page's header): a whole-page scan took 30–40 s in
    // the Playwright image once the library doubled, and timed out on a loaded machine. The Brand sections are
    // scanned the same way in brand.spec.ts. Titled `axe: <name> section` (`-g` picks one).
    for (const section of SECTIONS.filter((name) => !name.startsWith('brand-'))) {
      test(`axe: ${section} section has no violations and every button/svg is a library element`, async ({
        page,
        scenario,
        a11y,
        dataUi,
      }) => {
        await openGallery(page, scenario, section);
        await settlePopups(page);
        await a11y.expectNoViolations();
        await dataUi.expectAllStamped();
      });
    }

    test('overlays: dialog, drawer, menu and popover pass axe and the data-ui check while open', async ({
      page,
      scenario,
      a11y,
      dataUi,
    }, testInfo) => {
      const gallery = await openGallery(page, scenario, 'overlays');
      // 320×256 reflow project: an open dialog is taller than the viewport and scrolls, so its footer is
      // partly scrolled out of the popup; axe's target-size heuristic counts that scroll clip as "obscured"
      // (nothing overlaps the controls, and scrolling reveals them). Every other rule still applies there.
      const scan = testInfo.project.name === 'small' ? { disableRules: ['target-size'] } : {};
      const overlays = gallery.locator('[data-gallery-section="overlays"]');

      // Every popup is located by its accessible NAME: a dialog without one fails here, not only in axe
      // (whose A/AA tag set leaves aria-dialog-name out).
      const popoverTriggers = overlays.getByRole('button', { name: copy.overlays.popoverTrigger, exact: true });
      const openers = [
        {
          open: overlays.getByRole('button', { name: copy.overlays.dialogOpen }),
          popup: page.getByRole('dialog', { name: copy.overlays.dialogTitle }),
        },
        {
          open: overlays.getByRole('button', { name: copy.overlays.drawerOpen }),
          popup: page.getByRole('dialog', { name: copy.overlays.drawerTitle }),
        },
        {
          open: overlays.getByRole('button', { name: copy.overlays.menuLabel }),
          popup: page.getByRole('menu', { name: copy.overlays.menuLabel }),
        },
        // The titled popover is named by its title; the untitled (icon) one by its trigger's label.
        {
          open: popoverTriggers.nth(0),
          popup: page.getByRole('dialog', { name: copy.overlays.popoverTitle, exact: true }),
        },
        {
          open: popoverTriggers.nth(1),
          popup: page.getByRole('dialog', { name: copy.overlays.popoverTrigger, exact: true }),
        },
      ];
      await expect(popoverTriggers).toHaveCount(2);
      for (const { open, popup } of openers) {
        // Keyboard opening, as a keyboard or screen-reader user would: a menu then highlights its first
        // item (the item becomes the popup's tab stop, so a scrolling menu stays keyboard-operable).
        await open.focus();
        await page.keyboard.press('Enter');
        await expect(popup).toBeVisible();
        await settlePopups(page);
        await a11y.expectNoViolations(scan);
        await dataUi.expectAllStamped();
        await page.keyboard.press('Escape');
        await expect(popup).toBeHidden();
        // Focus returns to the control that opened it.
        await expect(open).toBeFocused();
      }
    });

    test('overlays and navigation: sheets, confirm, palette, lightbox and context menu pass axe while open', async ({
      page,
      scenario,
      a11y,
      dataUi,
    }, testInfo) => {
      const gallery = await openGallery(page, scenario, 'overlays-navigation');
      // Same reason as the overlays test above: a popup taller than 320×256 scrolls its controls out of view.
      const scan = testInfo.project.name === 'small' ? { disableRules: ['target-size'] } : {};
      const section = gallery.locator('[data-gallery-section="overlays-navigation"]');
      const button = (name: string) => section.getByRole('button', { name, exact: true });
      const openers = [
        { open: button(copy.sheet.openEnd), popup: page.getByRole('dialog', { name: copy.sheet.endTitle }) },
        { open: button(copy.sheet.openBottom), popup: page.getByRole('dialog', { name: copy.sheet.bottomTitle }) },
        {
          open: button(copy.confirmDialog.delete),
          popup: page.getByRole('alertdialog', { name: copy.confirmDialog.deleteTitle }),
        },
        {
          open: button(copy.commandPalette.open),
          popup: page.getByRole('dialog', { name: copy.commandPalette.label }),
        },
        {
          open: button(copy.commandPalette.openLoading),
          popup: page.getByRole('dialog', { name: copy.commandPalette.label }),
        },
        { open: button(copy.lightbox.open), popup: page.getByRole('dialog', { name: uiCopy.lightbox.label }) },
        {
          open: button(copy.contextMenu.file),
          popup: page.getByRole('menu', { name: copy.contextMenu.label }),
          key: 'Shift+F10',
        },
      ];
      for (const { open, popup, key = 'Enter' } of openers) {
        await open.focus();
        await page.keyboard.press(key);
        await expect(popup).toBeVisible();
        await settlePopups(page);
        await a11y.expectNoViolations(scan);
        await dataUi.expectAllStamped();
        await page.keyboard.press('Escape');
        await expect(popup).toBeHidden();
        await expect(open).toBeFocused();
      }
    });

    test('assistant parts: model picker, reason menu, More menu and citation preview pass axe while open', async ({
      page,
      scenario,
      a11y,
      dataUi,
    }) => {
      const gallery = await openGallery(page, scenario, 'assistant-parts');
      const section = gallery.locator('[data-gallery-section="assistant-parts"]');
      // Base UI's focus guards (aria-hidden spans that pass focus straight on to the popup or its trigger; they
      // never hold it) are reported by axe's aria-hidden-focus only when this section sits far down the scrolled
      // gallery at 200% text: its visibility heuristic for fixed elements inside a scrolled container. The
      // overlays test, near the top, sees the same guards pass. Everything else in the scan still applies.
      const scan = { exclude: ['[data-base-ui-focus-guard]'] };
      const chosenReason = uiCopy.feedback.reasonChosen.replace('{reason}', uiCopy.feedback.reasons.unhelpful);
      const openers = [
        {
          open: section.getByRole('combobox', { name: copy.assistantParts.modelLabel }).first(),
          popup: page.getByRole('listbox', { name: copy.assistantParts.modelLabel }),
        },
        { open: section.getByRole('button', { name: chosenReason }), popup: page.getByRole('menu') },
        {
          open: section.getByRole('button', { name: uiCopy.messageActions.more }).last(),
          popup: page.getByRole('menu', { name: uiCopy.messageActions.more }),
        },
      ];
      for (const { open, popup } of openers) {
        await open.focus();
        await page.keyboard.press('Enter');
        await expect(popup).toBeVisible();
        await settlePopups(page);
        await a11y.expectNoViolations(scan);
        await dataUi.expectAllStamped();
        await page.keyboard.press('Escape');
        await expect(popup).toBeHidden();
        await expect(open).toBeFocused();
      }
      // The model picker reads an unavailable model (arrow keys reach it) but never picks it.
      const picker = openers[0]?.open;
      if (picker === undefined) throw new Error('no picker');
      await picker.focus();
      await page.keyboard.press('Enter');
      const list = page.getByRole('listbox', { name: copy.assistantParts.modelLabel });
      const unavailable = list.getByRole('option', { name: new RegExp(copy.assistantParts.models.soar) });
      await expect(unavailable).toHaveAttribute('aria-disabled', 'true');
      // Keys reach the list only once opening has moved focus to the selected option. A key pressed before that
      // goes to the trigger, which ignores End: the race that failed about one run in three.
      await expect(list.getByRole('option', { selected: true })).toBeFocused();
      await page.keyboard.press('End');
      await expect(unavailable).toHaveAttribute('data-highlighted', '');
      await page.keyboard.press('Enter');
      await expect(picker).toHaveText(new RegExp(copy.assistantParts.models.swift));
      await page.keyboard.press('Escape');
      // A citation marker shows its preview on keyboard focus, and Escape dismisses it.
      const marker = section.getByRole('link', { name: new RegExp(copy.assistantParts.sources.first) }).first();
      await marker.focus();
      const preview = page.locator('[data-ui="citation-preview"]');
      await expect(preview).toBeVisible();
      await expect(preview).toContainText(copy.assistantParts.sources.firstSnippet);
      await settlePopups(page);
      await a11y.expectNoViolations(scan);
      await page.keyboard.press('Escape');
      await expect(preview).toBeHidden();
      await expect(marker).toBeFocused();
    });

    // One test per section, titled `screenshot: <name> section`, so one section's baselines regenerate alone:
    // `-g "screenshot: <name> section"` (the words around the name keep `navigation` from matching
    // `overlays-navigation`). pnpm new:component prints that command.
    for (const section of SECTIONS) {
      test(`screenshot: ${section} section`, async ({ page, scenario }, testInfo) => {
        test.skip(testInfo.project.name !== 'chromium', 'Visual baselines are Chromium desktop only.');
        // The whole page, as the baselines were rendered (a section alone differs by a few pixels: a separate render).
        const gallery = await openGallery(page, scenario);
        // Looping watchers are not caught at one frame from run to run: the section's own preview switch shows their
        // resting frame (what reduced motion shows). It goes FIRST, before the window grows to the section's height
        // below, so nothing animates while the capture waits for the page to be stable.
        if (section === 'mascot') {
          await gallery
            .locator('[data-gallery-section="mascot"]')
            .getByRole('switch', { name: copy.mascot.reducedMotion })
            .click();
        }
        // The 3D section shows a fallback where headless WebGL cannot draw: its baseline is the Playwright image's.
        if (section === 'three-d') test.skip(!(await canDrawWebGL(page)), CANNOT_DRAW);
        // The shell's main scrolls, not the document, so the part of a section outside the window is never painted
        // into its capture (it comes out blank or cut off). A section taller than the window makes the window its
        // height first (the width, which decides the layout class and every section's layout, stays the same).
        // Only as tall as this section, not the tallest: everything in the window is painted on every frame its
        // animations run, and a window over many sections (17 000 px) took seconds a frame on a loaded machine, so the
        // screenshot's wait for two still frames ran out ("waiting for element to be stable") with nothing moving.
        const locator = gallery.locator(`[data-gallery-section="${section}"]`);
        const height = await locator.evaluate((element) => element.getBoundingClientRect().height);
        const viewport = page.viewportSize();
        if (!viewport) throw new Error('no viewport');
        const margin = 160; // the page header and a little room around the section
        if (height + margin > viewport.height) {
          await page.setViewportSize({ width: viewport.width, height: Math.ceil(height + margin) });
        }
        await locator.scrollIntoViewIfNeeded();
        // A partly visible section is aligned to the scroller's nearest edge, and scroll offsets snap to device
        // pixels: a section edge at a fractional offset (another brand's sizes) can stay a sub-pixel sliver outside.
        // The scroller moves on by that remainder, rounded up, so the section is wholly inside.
        await locator.evaluate((element) => {
          let scroller = element.parentElement;
          while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) {
            scroller = scroller.parentElement;
          }
          if (!scroller) return;
          const box = element.getBoundingClientRect();
          const top = scroller.getBoundingClientRect().top + scroller.clientTop;
          const bottom = top + scroller.clientHeight;
          if (box.bottom > bottom) scroller.scrollTop += Math.ceil(box.bottom - bottom);
          else if (box.top < top) scroller.scrollTop -= Math.ceil(top - box.top);
        });
        // Wholly in the window, so every pixel of it is painted.
        await expect(locator).toBeInViewport({ ratio: 1 });
        // 3D views: wait until each has settled; their stage is masked (software and GPU rasterizers differ, and a
        // host whose headless WebGL cannot draw shows the fallback there; the 3D browser tests check what is drawn).
        await expect(locator.locator('[data-ui="scene-3d"][aria-busy="true"]')).toHaveCount(0, { timeout: 30_000 });
        await expect(locator).toHaveScreenshot(`${theme}-${section}.png`, {
          mask: [locator.locator('[data-ui="scene-3d-stage"]')],
          animations: 'disabled',
          caret: 'hide',
          // Sub-pixel text anti-aliasing differs slightly between GPU and software rasterization.
          maxDiffPixelRatio: 0.002,
          // The capture's budget, not the comparison: on a loaded runner a tall section's frames take long enough that
          // "waiting for element to be stable" (two equal frames before the scroll-into-view) ran out at the default
          // 5 s with nothing moving (10 of the 12 e2e-visual failures at 36873cebea2b, different sections each run).
          // The pixels are still compared against the baseline exactly as before.
          timeout: 15_000,
        });
      });
    }
  });
}

test.describe('gallery: central styling', () => {
  test('overriding one Pressable token on :root restyles every button-like element', async ({ page, scenario }) => {
    const gallery = await openGallery(page, scenario);
    const override = 'cubic-bezier(0.11, 0.22, 0.33, 0.44)';
    // One synchronous pass in the page over one list of elements: read, override, read again. Reading from the runner
    // twice would query the list twice, and any part re-rendered in between (a virtualized row, a component swapping
    // its parts) would pair one element's value with another's, or with a detached element's empty style.
    const { count, before, unchanged } = await gallery.evaluate(
      (root, { selector, value }) => {
        const elements = [...root.querySelectorAll(selector)];
        const read = (): string[] => elements.map((element) => getComputedStyle(element).transitionTimingFunction);
        const was = read();
        document.documentElement.style.setProperty('--easing-standard', value);
        const now = read();
        return {
          count: elements.length,
          before: was,
          unchanged: now
            .map((style, index) => ({ value: style, index, element: elements[index]?.outerHTML.slice(0, 120) }))
            .filter(({ value: style, index }) => style === was[index] || style !== value),
        };
      },
      { selector: BUTTON_LIKE, value: override },
    );
    // The gallery renders every component: dozens of buttons, toggles, tabs, switches, menu triggers, rows.
    expect(count).toBeGreaterThan(40);
    expect(new Set(before).has(override)).toBe(false);
    expect(unchanged, 'button-like elements not driven by the Pressable stylesheet').toEqual([]);
  });

  test("the library's styles win the cascade: filled buttons keep their own ink over the reset", async ({
    page,
    scenario,
  }) => {
    // The token flip above proves every button reads the Pressable stylesheet; it cannot see that stylesheet
    // LOSING to the reset (`button { color: inherit }`), which is what a mis-ordered `@layer` statement in a
    // production bundle does. Primary/danger ink differs from the inherited body ink, so it can.
    const gallery = await openGallery(page, scenario, 'actions');
    const actions = gallery.locator('[data-gallery-section="actions"]');
    const tokenColor = (token: string): Promise<string> =>
      page.evaluate((name) => {
        const probe = document.createElement('span');
        probe.style.color = `var(${name})`;
        document.body.append(probe);
        const value = getComputedStyle(probe).color;
        probe.remove();
        return value;
      }, token);
    const ink = (name: string): Promise<string> =>
      actions.getByRole('button', { name, exact: true }).evaluate((element) => getComputedStyle(element).color);

    expect(await ink(copy.actions.primary)).toBe(await tokenColor('--color-accent-fg'));
    expect(await ink(copy.actions.danger)).toBe(await tokenColor('--color-danger-fg'));
    expect(await tokenColor('--color-accent-fg')).not.toBe(await tokenColor('--color-fg'));
  });

  test('the theme toggle drives html[data-theme]', async ({ page, scenario }) => {
    const gallery = await openGallery(page, scenario, 'actions');
    const html = page.locator('html');
    const toolbar = gallery.getByRole('group', { name: /theme/i });
    await toolbar.getByRole('button', { name: /dark/i }).click();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await toolbar.getByRole('button', { name: /light/i }).click();
    await expect(html).toHaveAttribute('data-theme', 'light');
    await toolbar.getByRole('button', { name: /system/i }).click();
    await expect(html).not.toHaveAttribute('data-theme');
  });
});

test.describe('gallery: brand tokens reach their targets', () => {
  test('code blocks render in the brand mono face, not the UA monospace', async ({ page, scenario }) => {
    const gallery = await openGallery(page, scenario, 'code');
    const mono = await resolveToken(page, 'font-family', '--font-mono');
    const code = gallery.locator('[data-ui="code-block"] pre code').first();
    await expect(code).toBeAttached();
    const faces = await code.evaluate((element) => [
      getComputedStyle(element).fontFamily,
      ...[...element.querySelectorAll('span')].slice(0, 5).map((span) => getComputedStyle(span).fontFamily),
    ]);
    expect(new Set(faces)).toEqual(new Set([mono]));
  });

  test('programmatic focus targets show the brand ring on keyboard use and no UA outline otherwise', async ({
    page,
    scenario,
  }) => {
    const gallery = await openGallery(page, scenario, 'actions');
    const ring = await resolveToken(page, 'outline-color', '--focus-ring-color');
    await page.evaluate(() => {
      const marker = document.createElement('div');
      marker.dataset['focusTarget'] = '';
      marker.dataset['testid'] = 'focus-target';
      marker.tabIndex = -1;
      marker.textContent = '.';
      document.querySelector('main')?.append(marker);
    });
    const outline = (locator: Locator) =>
      locator.evaluate((element) => {
        const style = getComputedStyle(element);
        return { visible: element.matches(':focus-visible'), style: style.outlineStyle, color: style.outlineColor };
      });

    for (const target of [page.locator('main'), page.getByTestId('focus-target')]) {
      // Keyboard modality (Tab), then a scripted focus (RouteFocus, focus rescue, list end): the brand ring.
      await page.keyboard.press('Tab');
      await target.evaluate((element) => {
        (element as HTMLElement).focus({ preventScroll: true });
      });
      expect(await outline(target)).toEqual({ visible: true, style: 'solid', color: ring });

      // Pointer modality, then a scripted focus: no ring at all (never the UA's `auto` outline).
      await gallery.getByRole('heading', { level: 1 }).click();
      await target.evaluate((element) => {
        (element as HTMLElement).focus({ preventScroll: true });
      });
      expect(await outline(target)).toMatchObject({ visible: false, style: 'none' });
    }
  });

  test('popups share one enter scale, leave on the exit curve, and the drawer stacks on its own layer', async ({
    page,
    scenario,
  }) => {
    // Zero durations: computed values are the end states, not mid-transition samples.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const gallery = await openGallery(page, scenario, 'overlays');
    const overlays = gallery.locator('[data-gallery-section="overlays"]');
    const exit = await resolveToken(page, 'transition-timing-function', '--easing-exit');
    expect(exit).not.toBe(await resolveToken(page, 'transition-timing-function', '--easing-standard'));
    /** The popup's enter state (scale) and exit curve, read by putting it in each state for a moment. */
    const motion = (popup: Locator) =>
      popup.evaluate((element) => {
        element.setAttribute('data-starting-style', '');
        const scale = getComputedStyle(element).scale;
        element.removeAttribute('data-starting-style');
        element.setAttribute('data-ending-style', '');
        const curve = getComputedStyle(element).transitionTimingFunction;
        element.removeAttribute('data-ending-style');
        return { scale, curve };
      });

    const popups = [
      {
        open: overlays.getByRole('button', { name: copy.overlays.dialogOpen }),
        popup: page.getByRole('dialog', { name: copy.overlays.dialogTitle }),
      },
      {
        open: overlays.getByRole('button', { name: copy.overlays.menuLabel }),
        popup: page.getByRole('menu', { name: copy.overlays.menuLabel }),
      },
      {
        open: overlays.getByRole('button', { name: copy.overlays.popoverTrigger, exact: true }).first(),
        popup: page.getByRole('dialog', { name: copy.overlays.popoverTitle, exact: true }),
      },
    ];
    const scales = new Set<string>();
    for (const { open, popup } of popups) {
      await open.click();
      await expect(popup).toBeVisible();
      await settlePopups(page);
      const { scale, curve } = await motion(popup);
      scales.add(scale);
      expect(curve).toBe(exit);
      await page.keyboard.press('Escape');
      await expect(popup).toBeHidden();
    }
    await overlays.getByRole('button', { name: copy.overlays.tooltipTrigger }).hover();
    const tooltip = page.getByText(copy.overlays.tooltipContent);
    await expect(tooltip).toBeVisible();
    const tip = await motion(tooltip);
    scales.add(tip.scale);
    expect(tip.curve).toBe(exit);
    expect([...scales]).toHaveLength(1);
    expect([...scales][0]).not.toBe('none');

    // The drawer is on the drawer layer with its backdrop below it: nothing covers the open drawer.
    await page.mouse.move(0, 0);
    await overlays.getByRole('button', { name: copy.overlays.drawerOpen }).click();
    const drawer = page.getByRole('dialog', { name: copy.overlays.drawerTitle });
    await expect(drawer).toBeVisible();
    await settlePopups(page);
    expect(await drawer.evaluate((element) => getComputedStyle(element).zIndex)).toBe(
      await resolveToken(page, 'z-index', '--z-drawer'),
    );
    expect((await motion(drawer)).curve).toBe(exit);
    const covered = await drawer.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return hit === null || !element.contains(hit);
    });
    expect(covered).toBe(false);
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
  });

  test('the keyboard-scrollable region specimen scrolls (its frame bounds it)', async ({ page, scenario }) => {
    const gallery = await openGallery(page, scenario, 'lists');
    const region = gallery.getByRole('region', { name: copy.lists.scrollLabel });
    await region.scrollIntoViewIfNeeded();
    const metrics = () =>
      region.evaluate((element) => ({
        overflows: element.scrollHeight > element.clientHeight,
        fitsFrame:
          element.getBoundingClientRect().bottom <= (element.parentElement?.getBoundingClientRect().bottom ?? 0) + 1,
      }));
    expect(await metrics()).toEqual({ overflows: true, fitsFrame: true });
    await region.focus();
    await page.keyboard.press('PageDown');
    await expect.poll(() => region.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  });
});

test.describe('gallery: toasts', () => {
  test('neutral and danger toasts pass axe with nothing aria-hidden focusable, above the bottom tabs', async ({
    page,
    scenario,
    a11y,
    dataUi,
  }) => {
    // The section with the toast buttons, and the one with bottom-tab NavItems (below): not the whole library, which
    // with a scan and a larger text size on a loaded machine took the test's whole time.
    const gallery = await openGallery(page, scenario, ['feedback', 'navigation']);
    await gallery.getByRole('button', { name: copy.feedback.toastNeutral }).click();
    await gallery.getByRole('button', { name: copy.feedback.toastDanger }).click();
    const region = page.getByRole('region', { name: uiCopy.toast.region });
    const toasts = region.getByRole('dialog');
    await expect(toasts).toHaveCount(2);
    // Hovering the stack pauses the auto-dismiss timers while the checks run.
    await toasts.first().hover();
    await settlePopups(page);
    await a11y.expectNoViolations({ include: ['[data-ui="toast-region"]'] });
    await dataUi.expectAllStamped();
    expect(
      await region
        .locator('[aria-hidden="true"]:is(button, [tabindex]), [aria-hidden="true"] :is(button, [tabindex])')
        .count(),
    ).toBe(0);

    // The gallery renders bottom-tab NavItems (as the shell does on phones): the stack sits above that bar.
    const tabs = Number.parseFloat(await resolveToken(page, 'block-size', '--layout-bottom-tabs-height'));
    const box = await region.boundingBox();
    const viewport = page.viewportSize();
    expect(box).not.toBeNull();
    expect(viewport).not.toBeNull();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual((viewport?.height ?? 0) - tabs + 1);
  });
});

test.describe('gallery: small viewports', () => {
  test('a dialog taller than 320×256 scrolls as a whole and its footer is never covered @skip-variants', async ({
    page,
    scenario,
  }) => {
    await page.setViewportSize({ width: 320, height: 256 });
    const gallery = await openGallery(page, scenario, 'overlays');
    const open = gallery.getByRole('button', { name: copy.overlays.dialogOpen });
    await open.scrollIntoViewIfNeeded();
    await open.click();
    const dialog = page.getByRole('dialog', { name: copy.overlays.dialogTitle });
    await expect(dialog).toBeVisible();
    await settlePopups(page);
    await dialog.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    const field = dialog.getByRole('textbox', { name: copy.overlays.dialogField });
    for (const name of [copy.overlays.dialogCancel, copy.overlays.dialogConfirm]) {
      const button = dialog.getByRole('button', { name, exact: true });
      const hitsItself = await button.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return hit !== null && element.contains(hit);
      });
      expect(hitsItself, `${name} is covered`).toBe(true);
      const fieldBox = await field.boundingBox();
      const buttonBox = await button.boundingBox();
      expect((fieldBox?.y ?? 0) + (fieldBox?.height ?? 0)).toBeLessThanOrEqual((buttonBox?.y ?? 0) + 1);
    }
    await dialog.getByRole('button', { name: copy.overlays.dialogCancel, exact: true }).click();
    await expect(dialog).toBeHidden();
  });

  test.describe('200% text on a phone', () => {
    test.use({ viewport: { width: 390, height: 800 }, rootFontSize: '200%' });

    test('segmented controls wrap instead of drawing labels over each other @skip-variants', async ({
      page,
      scenario,
    }) => {
      await openGallery(page, scenario);
      const problems = await page.locator('[data-ui="segment"]').evaluateAll((segments) => {
        const out: string[] = [];
        const boxes = segments.map((segment) => segment.getBoundingClientRect());
        segments.forEach((segment, i) => {
          if (segment.scrollWidth > segment.clientWidth + 1) out.push(`clipped: ${segment.textContent}`);
          const group = segment.parentElement?.getBoundingClientRect();
          const box = boxes[i];
          if (group !== undefined && box !== undefined && box.right > group.right + 1)
            out.push(`outside its group: ${segment.textContent}`);
          segments.forEach((other, j) => {
            const a = box;
            const b = boxes[j];
            if (j <= i || other.parentElement !== segment.parentElement || a === undefined || b === undefined) return;
            const overlap =
              a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
            if (overlap) out.push(`overlap: ${segment.textContent} / ${other.textContent}`);
          });
        });
        return out;
      });
      expect(problems).toEqual([]);
    });
  });
});

test.describe('gallery: forced colors', () => {
  test.use({ forcedColors: 'active' });

  for (const theme of THEMES) {
    test(`no text is painted in its backplate color (${theme})`, async ({ page, scenario, browserName }) => {
      // Chromium (Edge, Chrome, the Windows WebView2 app) paints a Canvas backplate behind text in forced
      // colors: text whose ink resolves to Canvas there (accent-fg, danger-fg, an inverted chip) vanishes.
      test.skip(browserName !== 'chromium', 'The text backplate is Chromium behavior.');
      await page.emulateMedia({ colorScheme: theme, forcedColors: 'active' });
      const gallery = await openGallery(page, scenario);
      // The gallery is long and its pictures settle late: hover again until the tooltip shows (a layout shift can
      // move the trigger from under a pointer that already rested on it).
      await expect(async () => {
        await gallery.getByRole('button', { name: copy.overlays.tooltipTrigger }).hover();
        await expect(page.getByText(copy.overlays.tooltipContent)).toBeVisible({ timeout: 2_000 });
      }).toPass();
      await settlePopups(page);
      const invisible = await page.evaluate(() => {
        const probe = document.createElement('span');
        probe.style.color = 'Canvas';
        document.body.append(probe);
        const canvas = getComputedStyle(probe).color;
        probe.remove();
        const transparent = (value: string): boolean => value === 'transparent' || value === 'rgba(0, 0, 0, 0)';
        const out: string[] = [];
        const seen = new Set<Element>();
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          const element = node.parentElement;
          if (element === null || seen.has(element) || (node.textContent ?? '').trim() === '') continue;
          seen.add(element);
          if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
          const style = getComputedStyle(element);
          // Opted out of forced colors: no backplate, the ink must differ from the surface it sits on.
          let surface = canvas;
          if (style.forcedColorAdjust === 'none') {
            for (let at: Element | null = element; at !== null; at = at.parentElement) {
              const background = getComputedStyle(at).backgroundColor;
              if (!transparent(background)) {
                surface = background;
                break;
              }
            }
          }
          if (style.color === surface)
            out.push(`${element.tagName.toLowerCase()} "${(node.textContent ?? '').trim()}"`);
        }
        return out;
      });
      expect(invisible).toEqual([]);
    });
  }

  test('selected, current and pressed states stay distinguishable (not by a vanished fill)', async ({
    page,
    scenario,
    browserName,
  }) => {
    test.skip(browserName === 'webkit', 'WebKit never activates forced colors.');
    const gallery = await openGallery(page, scenario);
    const background = (locator: Locator): Promise<string> =>
      locator.evaluate((element) => getComputedStyle(element).backgroundColor);
    const navItem = (placement: string, current: boolean): Locator =>
      gallery
        .locator(
          `[data-ui="nav-item"][data-placement="${placement}"]${current ? '[aria-current="page"]' : ':not([aria-current])'}`,
        )
        .first();
    const pairs: readonly (readonly [Locator, Locator])[] = [
      // Rail and bottom tabs light the pill around the icon (the link's first child), not the link itself.
      ...['rail', 'tabs'].map(
        (placement) =>
          [
            navItem(placement, true).locator(':scope > :first-child'),
            navItem(placement, false).locator(':scope > :first-child'),
          ] as const,
      ),
      // Drawer rows fill the row.
      [navItem('drawer', true), navItem('drawer', false)],
      [
        gallery.locator('[data-ui="segment"][aria-pressed="true"]').first(),
        gallery.locator('[data-ui="segment"][aria-pressed="false"]').first(),
      ],
      [
        gallery.locator('[role="option"][aria-selected="true"]').first(),
        gallery.locator('[role="option"][aria-selected="false"]').first(),
      ],
      [
        // The first tab list in the gallery (Tabs); the chat kit's emoji picker has one too.
        gallery.locator('[role="tab"][aria-selected="true"]').first(),
        gallery.locator('[role="tab"][aria-selected="false"]').first(),
      ],
    ];
    for (const [selected, plain] of pairs) {
      expect(await background(selected)).not.toBe(await background(plain));
    }
  });
});

test.describe('gallery: text area auto-grow', () => {
  test('the composer field grows with its content up to the composer max-height token', async ({
    page,
    scenario,
  }, testInfo) => {
    const gallery = await openGallery(page, scenario, 'composer');
    const field = gallery.locator('[data-gallery-section="composer"] textarea');
    // The fallbacks project hides field-sizing from CSS.supports(): the script fallback must take over.
    if (testInfo.project.name === 'fallbacks') await expect(field).toHaveAttribute('data-autosize', 'js');
    const height = (): Promise<number> => field.evaluate((element) => element.getBoundingClientRect().height);
    const initial = await height();

    // Below the cap the field fits its content exactly: no scrolled-away pixels, no scrollbar (a field sized
    // without its borders overflows by them — the script fallback's classic bug).
    const fits = (): Promise<boolean> =>
      field.evaluate((element) => element.scrollHeight <= element.clientHeight && element.scrollTop === 0);
    expect(await fits()).toBe(true);

    await field.fill(['one', 'two', 'three', 'four'].join('\n'));
    await expect.poll(height).toBeGreaterThan(initial);
    await expect.poll(fits).toBe(true);

    await field.fill(Array.from({ length: 60 }, (_, i) => String(i)).join('\n'));
    const cap = await field.evaluate((element) => Number.parseFloat(getComputedStyle(element).maxHeight));
    await expect.poll(height).toBeGreaterThan(initial * 2);
    expect(await height()).toBeLessThanOrEqual(cap + 1);
    // Beyond the cap the field scrolls instead of growing.
    expect(await field.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  });
});

test.describe('gallery: composer action', () => {
  test('a double-click on Send sends once: its second click never stops what it just sent @skip-variants', async ({
    page,
    scenario,
  }) => {
    const gallery = await openGallery(page, scenario, 'composer');
    const section = gallery.locator('[data-gallery-section="composer"]');
    const action = section.locator('[data-ui="composer-action"]');
    await section.locator('textarea').fill('double clicked');
    await expect(action).toHaveAttribute('data-mode', 'send');

    // Both clicks land on the one persistent element; the first swaps it to Stop before the second arrives.
    await action.dblclick();
    await expect(action).toHaveAttribute('data-mode', 'stop');
    await expect(action).toHaveAccessibleName(copy.composer.stop);

    // Past the swap guard a single click acts on the mode shown (Stop).
    const box = await action.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + (box?.height ?? 0) / 2);
    await page.waitForTimeout(500);
    await page.mouse.down();
    await page.mouse.up();
    await expect(action).toHaveAttribute('data-mode', 'send');
    // A slow double-click: its second click (clickCount 2) arrives after the guard, but it continues a
    // gesture that began on Stop, so it does not send.
    await page.waitForTimeout(500);
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    await page.waitForTimeout(100);
    await expect(action).toHaveAttribute('data-mode', 'send');

    // Keyboard activation is never held back: Enter right after a swap acts on the new mode.
    await action.focus();
    await page.keyboard.press('Enter');
    await expect(action).toHaveAttribute('data-mode', 'stop');
    await page.keyboard.press('Enter');
    await expect(action).toHaveAttribute('data-mode', 'send');
  });
});

test.describe('gallery: the shell owns scrolling', () => {
  test('the document itself never scrolls: no visually hidden box extends it', async ({ page, scenario, isMobile }) => {
    // The gallery's hidden texts sit deep inside the shell's scroller, and the announcer after the app frame.
    await openGallery(page, scenario);
    const documentScroll = () =>
      page.evaluate(() => {
        const root = document.scrollingElement ?? document.documentElement;
        return {
          block: root.scrollHeight - root.clientHeight,
          inline: root.scrollWidth - root.clientWidth,
          top: root.scrollTop,
        };
      });
    expect(await documentScroll()).toEqual({ block: 0, inline: 0, top: 0 });

    // A wheel over the app's own chrome (the primary navigation: rail or bottom tabs) has nothing to scroll.
    // Mobile projects have no wheel (mobile WebKit refuses it); the overflow check above covers them.
    if (isMobile) return;
    const nav = page.getByRole('navigation').first();
    const box = await nav.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + (box?.height ?? 0) / 2);
    await page.mouse.wheel(0, 400);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await documentScroll()).toEqual({ block: 0, inline: 0, top: 0 });
  });
});

test.describe('gallery: external links', () => {
  test('an external link opens through the platform adapter, never by navigating the app @skip-variants', async ({
    page,
    scenario,
  }) => {
    const gallery = await openGallery(page, scenario, 'navigation');
    const start = page.url();
    // The web adapter's openExternal ends in window.open(url, '_blank', 'noopener,noreferrer'): record it.
    await page.evaluate(() => {
      const calls: unknown[][] = [];
      Object.assign(window, { __opened: calls });
      window.open = (...args: unknown[]) => {
        calls.push(args);
        return null;
      };
    });
    const link = gallery.getByRole('link', { name: copy.navigation.external });
    const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    await expect(link).toHaveAccessibleName(
      new RegExp(`^${literal(copy.navigation.external)}\\s*${literal(uiCopy.link.external)}$`),
    );
    await expect(link).toHaveAttribute('target', '_blank');
    const popups: unknown[] = [];
    page.context().on('page', (popup) => popups.push(popup));
    await link.click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { readonly __opened: unknown[][] }).__opened))
      .toEqual([['https://www.w3.org/WAI/standards-guidelines/wcag/', '_blank', 'noopener,noreferrer']]);
    expect(popups).toEqual([]);
    expect(page.url()).toBe(start);
  });
});

test.describe('gallery: inputs and pickers', () => {
  test('the combobox list and the date popover pass axe and the data-ui check while open, and return focus', async ({
    page,
    scenario,
    a11y,
    dataUi,
  }, testInfo) => {
    const gallery = await openGallery(page, scenario, 'inputs');
    const scan = testInfo.project.name === 'small' ? { disableRules: ['target-size'] } : {};
    const inputs = gallery.locator('[data-gallery-section="inputs"]');

    const combobox = inputs.getByRole('combobox', { name: copy.inputs.timezone.label });
    const list = page.locator('[data-ui="combobox-popup"]').getByRole('listbox');
    await combobox.focus();
    await page.keyboard.press('ArrowDown');
    await expect(list).toBeVisible();
    await settlePopups(page);
    // While its list is open, Base UI's combobox hides the rest of the page from assistive technology
    // (aria-hidden, not inert: focus stays in the input, and Tab or Escape closes the list first), which axe's
    // aria-hidden-focus rule reports for every focusable control on the page. And where the list is short of room
    // (small window, 200% text) it scrolls without a focusable option: the combobox pattern drives it from the
    // input (aria-activedescendant), and the arrow keys scroll the highlighted option into view, which
    // scrollable-region-focusable cannot see. Every other rule still applies.
    await a11y.expectNoViolations({
      ...scan,
      disableRules: [...(scan.disableRules ?? []), 'aria-hidden-focus', 'scrollable-region-focusable'],
    });
    await dataUi.expectAllStamped();
    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
    await expect(combobox).toBeFocused();

    const choose = inputs.getByRole('button', { name: uiCopy.datePicker.choose }).first();
    await choose.focus();
    await page.keyboard.press('Enter');
    const popover = page.getByRole('dialog', { name: copy.inputs.datePicker.label });
    await expect(popover).toBeVisible();
    // Focus lands on the chosen day in the grid (the APG date picker dialog).
    await expect(popover.getByRole('grid').locator(':focus')).toHaveCount(1);
    await settlePopups(page);
    await a11y.expectNoViolations(scan);
    await dataUi.expectAllStamped();
    await page.keyboard.press('Escape');
    await expect(popover).toBeHidden();
    await expect(choose).toBeFocused();
  });

  test('a failed submit focuses the error summary, and its links focus the fields @skip-variants', async ({
    page,
    scenario,
  }) => {
    const gallery = await openGallery(page, scenario, 'inputs');
    const form = gallery.getByRole('form', { name: copy.inputs.captions.form });
    await form.getByRole('button', { name: copy.inputs.form.submit }).click();
    const summary = form.locator('[data-ui="error-summary"]');
    await expect(summary).toBeFocused();
    await summary.getByRole('link', { name: copy.inputs.form.emailError }).click();
    await expect(form.getByRole('textbox', { name: copy.inputs.form.email })).toBeFocused();
  });
});

test.describe('gallery: mascot', () => {
  test('the preview switch stills every watcher, and the intro plays over the shell, then gets out of the way @skip-variants', async ({
    page,
    scenario,
  }) => {
    const gallery = await openGallery(page, scenario, 'mascot');
    const section = gallery.locator('[data-gallery-section="mascot"]');
    // The watchers watch on a loop, the brand moment's once.
    await expect(section.locator('svg[data-ui="watcher"][data-motion="loop"]')).toHaveCount(3);
    await expect(section.locator('svg[data-ui="watcher"][data-motion="once"]')).toHaveCount(1);

    await section.getByRole('switch', { name: copy.mascot.reducedMotion }).click();
    await expect(section.locator('svg[data-ui="watcher"]:not([data-motion="still"])')).toHaveCount(0);

    await section.getByRole('button', { name: copy.mascot.intro.play }).click();
    const splash = section.locator('[data-ui="intro-splash"]');
    await expect(splash).toHaveAttribute('data-phase', 'splash');
    // The demo's app gets ready and the splash fades; the UI under it was there all along.
    await expect(splash).toHaveCount(0);
    await expect(section.getByText(copy.mascot.intro.main)).toBeVisible();

    // Any key skips a replay at once.
    await section.getByRole('button', { name: copy.mascot.intro.play }).click();
    await expect(splash).toHaveAttribute('data-phase', 'splash');
    await page.keyboard.press('Shift');
    await expect(splash).toHaveCount(0);
  });
});
