/**
 * The overlay kit (packages/ui/src/Overlay, Popout, Modal) in the gallery's overlay playground, on chromium, pixel (the
 * compact layout: popouts become bottom sheets) and text-200-compact:
 *  - every Popout preset opens, passes axe and the data-ui check, closes with Escape and gives focus back;
 *  - a Modal's Escape / backdrop / Close rules per dismiss mode, focus back to its opener;
 *  - every Modal preset passes axe; two blocking alerts never stack (the queue);
 *  - pinning (desktop): the panel stays while the page is used, Close returns focus.
 */
import type { Locator, Page } from '@playwright/test';
import { expect, test, type ScenarioFixture } from '../fixtures.ts';
import { openGallery } from '../gallery/open.ts';
import { en } from './support.ts';

const copy = en.gallery.overlayPlayground;

async function openPlayground(page: Page, scenario: ScenarioFixture): Promise<Locator> {
  const gallery = await openGallery(page, scenario, 'overlay-playground');
  return gallery.locator('[data-gallery-section="overlay-playground"]');
}

/** Waits for enter/exit transitions to finish (axe and focus checks look at the settled popup). */
async function settle(page: Page): Promise<void> {
  await expect(page.locator('[data-starting-style], [data-ending-style]')).toHaveCount(0);
  await page.evaluate(async () => {
    const running = document
      .getAnimations()
      .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime ?? Infinity));
    await Promise.all(running.map((animation) => animation.finished.catch(() => undefined)));
  });
}

async function choosePreset(section: Locator, name: string): Promise<void> {
  // The library's Select is a native select.
  await section.getByRole('combobox', { name: copy.popout.preset }).selectOption({ label: name });
}

test.describe('overlay kit', () => {
  test('every Popout preset opens, passes axe, closes with Escape and returns focus', async ({
    page,
    scenario,
    a11y,
    dataUi,
  }) => {
    // Every preset is opened, axe-scanned once its motion settles and closed: 17 to 20 s idle, 40 s in WebKit and
    // past Firefox's 30 s budget under a T3 run's load (W2, 2499b8d) while every step still passed.
    test.slow();
    const section = await openPlayground(page, scenario);
    for (const name of Object.values(copy.popout.presets)) {
      await choosePreset(section, name);
      const trigger = section.getByRole('button', { name: copy.popout.trigger, exact: true });
      await trigger.click();
      // Named by its title: a popout is always named.
      const popup = page.getByRole('dialog', { name: copy.popout.title });
      await expect(popup).toBeVisible();
      await settle(page);
      await a11y.expectNoViolations();
      await dataUi.expectAllStamped();
      await page.keyboard.press('Escape');
      await expect(popup).toBeHidden();
      // A coach mark leaves focus to its tour (Tour gives it back where it was before the tour).
      if (name !== copy.popout.presets.coachmark) await expect(trigger).toBeFocused();
    }
  });

  test('on a phone a sheet preset rises from the bottom edge; on a desktop it stays anchored', async ({
    page,
    scenario,
  }) => {
    const section = await openPlayground(page, scenario);
    // The sheet follows the compact layout class (the brand breakpoints), not the device: a narrow desktop is one too.
    const compact = (await page.locator('html').getAttribute('data-layout')) === 'compact';
    await section.getByRole('button', { name: copy.popout.trigger, exact: true }).click();
    const popup = page.getByRole('dialog', { name: copy.popout.title });
    await expect(popup).toBeVisible();
    await settle(page);
    const box = await popup.boundingBox();
    const viewport = page.viewportSize();
    expect(box).not.toBeNull();
    expect(viewport).not.toBeNull();
    const toBottom = (viewport?.height ?? 0) - ((box?.y ?? 0) + (box?.height ?? 0));
    if (compact) expect(toBottom).toBeLessThan(2);
    else expect(toBottom).toBeGreaterThan(2);
  });

  test('Modal dismiss modes: any closes on Escape; explicit only on Close; required only on an action', async ({
    page,
    scenario,
  }) => {
    const section = await openPlayground(page, scenario);
    const opener = section.getByRole('button', { name: copy.modal.open });
    // SegmentedControl: toggle buttons.
    const mode = (name: string) => section.getByRole('button', { name, exact: true });

    await opener.click();
    await expect(page.getByRole('dialog', { name: copy.modal.title })).toBeVisible();
    await settle(page);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: copy.modal.title })).toBeHidden();
    await expect(opener).toBeFocused();

    await mode(copy.modal.dismissModes.explicit).click();
    await opener.click();
    const explicit = page.getByRole('dialog', { name: copy.modal.title });
    await expect(explicit).toBeVisible();
    await settle(page);
    await page.keyboard.press('Escape');
    await expect(explicit).toBeVisible();
    await explicit.getByRole('button', { name: en.ui.dialog.close }).click();
    await expect(explicit).toBeHidden();
    await expect(opener).toBeFocused();

    await mode(copy.modal.dismissModes.required).click();
    await opener.click();
    const required = page.getByRole('alertdialog', { name: copy.modal.title });
    await expect(required).toBeVisible();
    await settle(page);
    await expect(required.getByRole('button', { name: en.ui.dialog.close })).toHaveCount(0);
    await page.keyboard.press('Escape');
    // A press on the scrim, outside the window, is ignored too.
    await page.mouse.click(4, 4);
    await expect(required).toBeVisible();
    await required.getByRole('button', { name: copy.modal.publish }).click();
    await expect(required).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test('every Modal preset passes axe; two blocking alerts never stack', async ({ page, scenario, a11y, dataUi }) => {
    // Several presets, each axe-scanned: the same budget as the Popout presets above.
    test.slow();
    const section = await openPlayground(page, scenario);
    const presets = copy.presets;
    const cases: readonly { readonly open: string; readonly name: string; readonly answer: string }[] = [
      { open: presets.decision, name: presets.decisionTitle, answer: presets.sync },
      { open: presets.alert, name: presets.alertTitle, answer: en.ui.modal.acknowledge },
      { open: presets.reauth, name: en.ui.reauthDialog.title, answer: en.ui.confirm.cancel },
      { open: presets.typed, name: presets.typedTitle, answer: en.ui.confirm.cancel },
    ];
    for (const { open, name, answer } of cases) {
      await section.getByRole('button', { name: open, exact: true }).click();
      const dialog = page.getByRole('dialog', { name }).or(page.getByRole('alertdialog', { name }));
      await expect(dialog).toBeVisible();
      await settle(page);
      await a11y.expectNoViolations();
      await dataUi.expectAllStamped();
      await dialog.getByRole('button', { name: answer, exact: true }).click();
      await expect(dialog).toBeHidden();
    }

    // Terms: Accept waits for the agreement.
    await section.getByRole('button', { name: presets.terms, exact: true }).click();
    const terms = page.getByRole('alertdialog', { name: presets.termsTitle });
    await expect(terms).toBeVisible();
    await settle(page);
    await a11y.expectNoViolations();
    const accept = terms.getByRole('button', { name: en.ui.modal.accept });
    await expect(accept).toBeDisabled();
    await terms.getByRole('checkbox', { name: presets.termsAgree }).check();
    await accept.click();
    await expect(terms).toBeHidden();

    // The queue: one alert at a time.
    await section.getByRole('button', { name: presets.queue, exact: true }).click();
    const alerts = page.getByRole('alertdialog', { name: presets.alertTitle });
    await expect(alerts).toHaveCount(1);
    await settle(page);
    await alerts.getByRole('button', { name: en.ui.modal.acknowledge }).click();
    await expect(alerts).toHaveCount(1);
    await settle(page);
    await alerts.getByRole('button', { name: en.ui.modal.acknowledge }).click();
    await expect(alerts).toHaveCount(0);
  });

  test('a pinned popout stays while the page is used, and Close gives focus back @skip-variants', async ({
    page,
    scenario,
    a11y,
    isMobile,
  }) => {
    test.skip(isMobile, 'phones show a sheet: no pinning');
    const section = await openPlayground(page, scenario);
    const trigger = section.getByRole('button', { name: copy.popout.trigger, exact: true });
    await trigger.click();
    await page.getByRole('button', { name: en.ui.popout.pin }).click();
    const panel = page.locator('[data-ui="popout-panel"]');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('data-mode', 'float');
    // Pinning closes the anchored popup into the panel: axe looks once its exit has finished (mid-fade, its text is
    // measured at the fade's opacity).
    await settle(page);
    await a11y.expectNoViolations();
    // The page stays usable beside it.
    await section.getByRole('button', { name: copy.modal.dismissModes.explicit, exact: true }).click();
    await expect(panel).toBeVisible();
    await panel.getByRole('button', { name: en.ui.popout.dock }).click();
    await expect(panel).toHaveAttribute('data-mode', 'dock');
    await panel.getByRole('button', { name: en.ui.popout.close }).click();
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});
