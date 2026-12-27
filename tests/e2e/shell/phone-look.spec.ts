/**
 * A look at the Code tab on phones and tablets (2026-11-26, the owner). Runs only with PW_LOOK=<folder>: it saves
 * screenshots there and prints what it measured, and asserts nothing a later fix would have to keep.
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { paths } from '../../../src/app/route-paths.ts';
import { CODE_PROJECT_PARAM } from '../../../src/features/code/params.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import { test } from '../fixtures.ts';
import { en } from './support.ts';

const OUT = process.env['PW_LOOK'] ?? '';
const SIZES = [
  { name: 'phone-390', width: 390, height: 844 },
  { name: 'phone-360', width: 360, height: 740 },
  { name: 'phone-land', width: 844, height: 390, touch: true },
  { name: 'tablet-820', width: 820, height: 1180 },
  { name: 'laptop-1024', width: 1024, height: 768 },
];
const LONG = Array.from(
  { length: 14 },
  (_, n) => `Line ${String(n + 1)}: make the hero section stack on narrow screens and keep the buttons tappable`,
).join('\n');

async function measure(page: Page, label: string): Promise<Record<string, unknown>> {
  return page.evaluate((tag) => {
    const box = (el: Element | null) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    };
    const field = document.querySelector('[data-ui="agent-composer"] textarea');
    const area = field instanceof HTMLTextAreaElement ? field : null;
    return {
      tag,
      layout:
        document.documentElement.dataset['layout'] ??
        document.querySelector('[data-layout]')?.getAttribute('data-layout'),
      viewport: { w: innerWidth, h: innerHeight },
      composer: box(document.querySelector('[data-ui="agent-composer"]')),
      field: area
        ? {
            ...box(area),
            scrollH: area.scrollHeight,
            clientH: area.clientHeight,
            overflowY: getComputedStyle(area).overflowY,
          }
        : null,
      transcript: box(document.querySelector('[data-ui="agent-transcript"], [data-ui="phone-timeline"], [role="log"]')),
      docScroll: { w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight },
    };
  }, label);
}

test.describe('the Code tab, looked at on small screens', () => {
  test.skip(OUT === '', 'set PW_LOOK=<folder> to run');
  for (const size of SIZES) {
    test(size.name, async ({ page, scenario, browserName }) => {
      // A phone on its side: emulated as a touch screen (a coarse pointer), as a real one reports.
      test.skip('touch' in size && browserName !== 'chromium', 'touch emulation through CDP');
      if ('touch' in size) {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' });
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      }
      test.setTimeout(90_000);
      await page.setViewportSize({ width: size.width, height: size.height });
      await scenario.gotoPath(
        `${paths.route('code')}?${new URLSearchParams({ [CODE_PROJECT_PARAM]: SAMPLE_PROJECT_ID }).toString()}`,
      );
      const composer = page.getByRole('textbox', { name: en.code.agent.composer.cuck }).first();
      await composer.waitFor({ timeout: 20_000 });
      const shots: Record<string, unknown>[] = [];
      const shot = async (step: string) => {
        await page.screenshot({ path: path.join(OUT, `${size.name}-${step}.png`) });
        shots.push(await measure(page, step));
      };
      await shot('1-open');
      await composer.fill('fix the failing test');
      await composer.press('Enter');
      await page.waitForTimeout(4_000);
      await shot('2-after-send');
      await composer.click();
      await composer.fill(LONG);
      await composer.press('End');
      await page.waitForTimeout(300);
      await shot('3-long-draft');
      writeFileSync(path.join(OUT, `${size.name}.json`), JSON.stringify(shots, null, 2));
    });
  }
});
