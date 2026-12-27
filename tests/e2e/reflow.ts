/**
 * The reflow check (WCAG 1.4.10 / 1.4.4), shared by tests/e2e/reflow.spec.ts (chat, every enabled feature's first
 * view, the settings dialog) and the feature specs that have more views than their first (`describeReflow` in
 * tests/e2e/shell/lab.spec.ts), so a feature's extra views are checked in its own spec and leave with it.
 * What it checks and why: the header of reflow.spec.ts.
 */
import type { Page } from '@playwright/test';
import type { RouteTarget } from '../harness/scenario.ts';
import { expect, test } from './fixtures.ts';

export interface PageUnderTest {
  readonly name: string;
  readonly target: RouteTarget;
  /** Extra query params: the settings dialog (`?settings`) or a feature's view (`?view=`). */
  readonly params?: Readonly<Record<string, string>>;
  /** What proves the page's content (not just its shell) has rendered. */
  readonly ready?: (page: Page) => Promise<void>;
}

/**
 * In-page: every reflow problem on the current page, described for the failure message.
 *
 * `scrollWidth` finds the candidates cheaply; each is then confirmed by what is actually PAINTED past its
 * padding box (text runs and element boxes), so overflow nobody can see does not count: visually hidden
 * text (clipped to 1 px) and transformed decoration (a spinning ring's rotated box) are left out.
 */
export function reflowProblems(): string[] {
  const describe = (element: Element): string => {
    const ui = element.getAttribute('data-ui');
    const label = ui ? `[data-ui=${ui}]` : `.${[...element.classList].join('.')}`;
    const text = element.textContent.replace(/\s+/g, ' ').trim().slice(0, 40);
    return `${element.tagName.toLowerCase()}${label} "${text}"`;
  };
  const isTransformed = (style: CSSStyleDeclaration): boolean =>
    style.transform !== 'none' || style.rotate !== 'none' || style.scale !== 'none' || style.translate !== 'none';
  const isClippedAway = (style: CSSStyleDeclaration): boolean =>
    style.clipPath !== 'none' || (style.getPropertyValue('clip') || 'auto') !== 'auto';

  /** Horizontal extent of what `root`'s descendants paint (viewport coordinates). */
  const paintedExtent = (root: Element): { left: number; right: number } => {
    let left = Number.POSITIVE_INFINITY;
    let right = Number.NEGATIVE_INFINITY;
    const include = (rect: DOMRect): void => {
      if (rect.width <= 0 || rect.height <= 0) return;
      left = Math.min(left, rect.left);
      right = Math.max(right, rect.right);
    };
    const visit = (node: Node): void => {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.textContent?.trim()) return;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) include(rect);
        return;
      }
      if (!(node instanceof Element)) return;
      const style = getComputedStyle(node);
      if (style.display === 'none' || isClippedAway(style) || isTransformed(style)) return;
      if (style.display !== 'contents' && style.visibility === 'visible') include(node.getBoundingClientRect());
      // A box that clips or scrolls paints nothing of its content outside itself.
      if (style.overflowX !== 'visible') return;
      for (const child of node.childNodes) visit(child);
    };
    for (const child of root.childNodes) visit(child);
    return { left, right };
  };

  const problems: string[] = [];
  const root = document.scrollingElement ?? document.documentElement;
  if (root.scrollWidth > window.innerWidth + 1) {
    problems.push(`the page scrolls sideways: ${String(root.scrollWidth)} px of content in ${String(innerWidth)} px`);
  }
  for (const element of document.body.querySelectorAll('*')) {
    if (!(element instanceof HTMLElement) || element.clientWidth === 0) continue;
    const style = getComputedStyle(element);
    if (style.display === 'inline' || style.display === 'contents' || style.visibility !== 'visible') continue;
    if (style.overflowX !== 'visible' || isClippedAway(style)) continue;
    if (element.scrollWidth - element.clientWidth <= 1) continue;
    const box = element.getBoundingClientRect();
    const inner = { left: box.left + element.clientLeft, right: box.left + element.clientLeft + element.clientWidth };
    const painted = paintedExtent(element);
    const overflow = Math.max(painted.right - inner.right, inner.left - painted.left);
    if (overflow > 1) problems.push(`${describe(element)} paints ${overflow.toFixed(0)} px outside its box`);
  }
  return problems;
}

/** One test per page: nothing scrolls sideways or paints outside its box, measured on the settled page. */
export function describeReflow(pages: readonly PageUnderTest[]): void {
  test.describe('reflow', () => {
    for (const { name, target, params, ready } of pages) {
      test(`${name}: nothing scrolls sideways or spills out of its box`, async ({ page, scenario }) => {
        await scenario.goto(target, null, params);
        // Hidden from assistive technology (not from view) while a modal dialog is over the page.
        await expect(page.getByRole('heading', { level: 1, includeHidden: true })).toBeVisible();
        await ready?.(page);
        // Measure the settled page: data loaded (no busy region left) and the brand fonts in place.
        await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        expect(await page.evaluate(reflowProblems)).toEqual([]);
      });
    }
  });
}
