/**
 * The pseudo-locale run: every page with `?pseudo` (src/dev/pseudo-locale.ts: every catalog string marked ⟦…⟧ and
 * ~30% longer) and `?mock=empty` (no server text), plus the settings dialog. Every visible or announced text node
 * and every accessible name given as an attribute must come from the catalog: it contains ⟦, or it is only digits,
 * punctuation and words `Intl` formats (month and weekday names, day periods, relative days). Anything else is
 * hard-coded text, or server text where the empty mock should have none.
 *
 * Pages come from config/features.ts (ENABLED), so a removed or added feature changes the run by itself; the chat
 * canvas is visited open while its capability is on.
 */
import type { Page } from '@playwright/test';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { CANVAS_PARAM } from '../../../src/app/route-paths.ts';
import { PSEUDO_PARAM } from '../../../src/copy/pseudo.ts';
import { MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { MOCK_SESSION } from '../../../src/mocks/auth.mock.ts';
import type { RouteTarget } from '../../harness/scenario.ts';
import { expect, test } from '../fixtures.ts';
import { ENABLED, SAMPLE_PAGE, SETTINGS_QUERY } from './support.ts';

interface PseudoPage {
  readonly name: string;
  readonly target: RouteTarget;
  readonly params?: Readonly<Record<string, string>>;
  readonly ready?: (page: Page) => Promise<void>;
}

const PAGES: readonly PseudoPage[] = [
  ...ENABLED.map((id): PseudoPage => ({ name: id, target: id })),
  // The chat canvas open on a document (capability `chat.canvas`; the empty mock answers a blank one).
  ...(CAPABILITIES.chat.canvas && ENABLED.includes('chat')
    ? [
        {
          name: 'chat canvas',
          target: { conversationId: MOCK_CONVERSATION_IDS.empty },
          params: { [CANVAS_PARAM]: 'doc-weekly-sync' },
          ready: async (page: Page) => {
            // The canvas's editor: the rich one (`chat.richCanvas`, its text loaded) or the markdown one.
            await expect(
              page.locator('[data-ui="document-editor"], [data-ui="rich-text-editor"] [data-rich-text-content]'),
            ).toBeVisible();
          },
        } satisfies PseudoPage,
      ]
    : []),
  {
    name: 'settings dialog',
    target: SAMPLE_PAGE,
    params: SETTINGS_QUERY,
    ready: async (page) => {
      // By role alone: its name is pseudo text here.
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  },
];

/**
 * Server text the empty mock still shows: the local person (the session has no empty person). Allowed exactly,
 * with the initials their avatar draws; nothing else from a server may appear.
 */
const { displayName, email } = MOCK_SESSION.user;
const PROFILE_DATA: readonly string[] = [
  displayName,
  email,
  displayName
    .split(/\s+/)
    .map((part) => part[0] ?? '')
    .join(''),
];

/** Runs in the page: every text node and named attribute whose text is not from the catalog (or `data`). */
function untranslated(data: readonly string[]): string[] {
  const words = new Set<string>();
  const addWords = (text: string): void => {
    for (const word of text.split(/[^\p{L}]+/u)) if (word !== '') words.add(word.toLowerCase());
  };
  const locale = document.documentElement.lang || undefined;
  for (let month = 0; month < 12; month++) {
    const date = new Date(2026, month, 1);
    for (const style of ['long', 'short', 'narrow'] as const) {
      addWords(new Intl.DateTimeFormat(locale, { month: style }).format(date));
    }
  }
  for (let day = 1; day <= 7; day++) {
    const date = new Date(2026, 1, day, 9);
    for (const style of ['long', 'short', 'narrow'] as const) {
      addWords(new Intl.DateTimeFormat(locale, { weekday: style }).format(date));
    }
    addWords(new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(date));
    addWords(new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(new Date(2026, 1, day, 21)));
  }
  for (const style of ['long', 'short', 'narrow'] as const) {
    const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style });
    for (const unit of ['second', 'minute', 'hour', 'day', 'week', 'month', 'year'] as const) {
      for (const value of [-2, -1, 0, 1, 2]) addWords(relative.format(value, unit));
    }
  }
  const fromCatalog = (text: string): boolean => {
    if (data.includes(text)) return true;
    // Innermost first, until none is left: a catalog string may interpolate others (⟦⟦In app⟧ for ⟦Mentions⟧⟧).
    let outside = text;
    for (let inner = outside.replace(/⟦[^⟦⟧]*⟧/g, ' '); inner !== outside; inner = outside.replace(/⟦[^⟦⟧]*⟧/g, ' ')) {
      outside = inner;
    }
    return outside.split(/[^\p{L}]+/u).every((word) => word === '' || words.has(word.toLowerCase()));
  };

  const found: string[] = [];
  const describe = (element: Element): string => {
    const ui = element.closest('[data-ui]')?.getAttribute('data-ui');
    return `${element.tagName.toLowerCase()}${ui ? ` in [data-ui=${ui}]` : ''}`;
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    const text = node.textContent?.trim() ?? '';
    if (!parent || text === '' || parent.closest('script, style, noscript')) continue;
    // The wordmark is the brand's art: its name in letters from the brand file, never a sentence to translate (its
    // label, when it has one, is the catalog's and is checked below).
    if (parent.closest('[data-ui="wordmark"]')) continue;
    // Rendered or announced: display:none and content-visibility:hidden are neither (visually hidden text is both).
    if (!parent.checkVisibility()) continue;
    if (!fromCatalog(text)) found.push(`${describe(parent)}: "${text}"`);
  }
  const NAMED = [
    'aria-label',
    'aria-description',
    'aria-roledescription',
    'aria-valuetext',
    'title',
    'alt',
    'placeholder',
  ];
  for (const element of document.querySelectorAll(NAMED.map((name) => `[${name}]`).join(','))) {
    if (!element.checkVisibility() && element.getAttribute('aria-hidden') !== 'false') continue;
    for (const name of NAMED) {
      const value = element.getAttribute(name)?.trim();
      if (value && !fromCatalog(value)) found.push(`${describe(element)} [${name}]: "${value}"`);
    }
  }
  return found;
}

test.describe('pseudo-locale: every string on every page comes from the catalog', () => {
  for (const { name, target, params = {}, ready } of PAGES) {
    test(`${name} @skip-variants`, async ({ page, scenario }) => {
      await scenario.goto(target, 'empty', { ...params, [PSEUDO_PARAM]: '' });
      await expect(page.getByRole('heading', { level: 1, includeHidden: true })).toContainText('⟦');
      await ready?.(page);
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
      expect(await page.evaluate(untranslated, PROFILE_DATA)).toEqual([]);
    });
  }
});
