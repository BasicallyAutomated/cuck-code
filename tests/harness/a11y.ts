/**
 * axe-core wrapper for e2e specs: one tag set (WCAG 2.0/2.1/2.2 A + AA as axe tags them) for every
 * route × state × theme × layout scan. Disabling a rule is per call and must carry a reason in the spec.
 */
import { AxeBuilder } from '@axe-core/playwright';
import type { Page } from '@playwright/test';

export const A11Y_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] as const;

type AxeResults = Awaited<ReturnType<AxeBuilder['analyze']>>;
export type A11yViolation = AxeResults['violations'][number];

export interface A11yScanOptions {
  /** Limit the scan to these selectors (default: the whole document). */
  readonly include?: readonly string[];
  readonly exclude?: readonly string[];
  /** Rule ids to skip — always with a comment in the calling spec saying why. */
  readonly disableRules?: readonly string[];
}

/**
 * Left out of every scan: Base UI's focus guards, the visually hidden `aria-hidden` spans (tabindex 0) around an
 * open popup and its trigger that pass focus straight on to the popup or back to the trigger and never hold it.
 * Their markup is the same in every engine, but axe's aria-hidden-focus judges them by its "is a modal open"
 * guess (a visible dialog anywhere on screen, sampled points covered), so the same popup passes in Chromium and
 * fails in WebKit, or passes once its enter transition is over and fails while it runs. Nothing else is excluded:
 * focusable content under any other aria-hidden still fails.
 */
const FOCUS_GUARDS = '[data-base-ui-focus-guard]';

export async function scanA11y(page: Page, options: A11yScanOptions = {}): Promise<readonly A11yViolation[]> {
  let builder = new AxeBuilder({ page }).withTags([...A11Y_TAGS]).exclude(FOCUS_GUARDS);
  for (const selector of options.include ?? []) builder = builder.include(selector);
  for (const selector of options.exclude ?? []) builder = builder.exclude(selector);
  const disabled = options.disableRules ?? [];
  if (disabled.length > 0) builder = builder.disableRules([...disabled]);
  const results = await builder.analyze();
  return results.violations;
}

/** Human-readable summary for assertion messages: rule, impact, help and the first few offending nodes. */
export function formatA11yViolations(violations: readonly A11yViolation[], maxNodes = 5): string {
  return violations
    .map((violation) => {
      const nodes = violation.nodes
        .slice(0, maxNodes)
        .map((node) => `    - ${node.target.join(' ')}`)
        .join('\n');
      const more = violation.nodes.length > maxNodes ? `\n    … ${String(violation.nodes.length - maxNodes)} more` : '';
      return `[${violation.impact ?? 'unknown'}] ${violation.id}: ${violation.help} (${violation.helpUrl})\n${nodes}${more}`;
    })
    .join('\n');
}
