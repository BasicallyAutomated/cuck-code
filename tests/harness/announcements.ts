/**
 * What the app announces to screen readers (the UI library's Announcer live regions), recorded in the page so a
 * spec can assert "announced once" without timing races. Shared by every feature's specs.
 */
import type { Page } from '@playwright/test';

export interface Announcement {
  readonly politeness: string;
  readonly text: string;
}

/** Records every message the app announces from now on (both live regions). */
export async function recordAnnouncements(page: Page): Promise<void> {
  await page.locator('[data-ui="announcer"]').waitFor({ state: 'attached' });
  await page.evaluate(() => {
    const host = document.querySelector('[data-ui="announcer"]');
    if (!host) throw new Error('announcer missing');
    const log: { politeness: string; text: string }[] = [];
    (window as unknown as { __announced: typeof log }).__announced = log;
    new MutationObserver((records) => {
      for (const record of records) {
        const region = record.target instanceof Element ? record.target.closest('[aria-live]') : null;
        for (const node of record.addedNodes) {
          log.push({ politeness: region?.getAttribute('aria-live') ?? '?', text: node.textContent ?? '' });
        }
      }
    }).observe(host, { childList: true, subtree: true });
  });
}

/** Everything announced since `recordAnnouncements`, in order. */
export function announcements(page: Page): Promise<readonly Announcement[]> {
  return page.evaluate(
    () => (window as unknown as { __announced?: { politeness: string; text: string }[] }).__announced ?? [],
  );
}
