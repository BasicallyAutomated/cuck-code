/**
 * Intent prefetch end to end (src/app/prefetch, PREFETCH in config/app.config.ts): resting the pointer on a nav item
 * loads its route's chunk and warms its primary query BEFORE the click, so the click shows the page populated with no
 * loading state; a touch starts it too; a save-data connection starts nothing. The idle prefetch is kept out of the
 * way by reporting a 2G connection (it skips 2G; intent does not), so every chunk request seen here is the intent's.
 * Pages come from the manifests (SAMPLE_PAGES), so disabling or removing a feature never breaks this spec.
 * Beyond links: a "Go to" entry of the ⌘K palette prefetches its page when the highlight rests on it, and a chat
 * conversation row prefetches that conversation's messages when the pointer rests on it.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { PageRouteId } from '../../../src/app/route-paths.ts';
import { expect, test } from '../fixtures.ts';
import { resolveE2eServer } from '../server.ts';
import { messageRequests, requestLog, revealConversation } from '../chat/support.ts';
import { en, featureEnabled, fill, NAV_ORDER, pageHeading, SAMPLE_PAGES } from './support.ts';

/** The page hovered, and the page it is hovered from. */
const TARGET: PageRouteId | undefined = SAMPLE_PAGES[0];
const START: PageRouteId | undefined = NAV_ORDER.find((id) => id !== TARGET);

/** The built file of a route module (`assets/route-<hash>.js`), from the build's Vite manifest. */
function routeChunk(id: PageRouteId): string {
  const server = resolveE2eServer();
  const manifest = JSON.parse(
    readFileSync(path.join(server.repoRoot, server.outDir, '.vite', 'manifest.json'), 'utf8'),
  ) as Readonly<Record<string, { readonly file: string }>>;
  const entry = manifest[`src/features/${id}/route.tsx`];
  if (entry === undefined) throw new Error(`no chunk for ${id} in the e2e build`);
  return `/${entry.file}`;
}

/** Reports a connection to the app before its first script: 2G turns the idle prefetch off. */
async function connection(page: Page, info: { readonly effectiveType: string; readonly saveData: boolean }) {
  await page.addInitScript((value) => {
    Object.defineProperty(navigator, 'connection', { configurable: true, value });
  }, info);
}

/** Every same-origin path the page requested, in order. */
function requested(page: Page): string[] {
  const paths: string[] = [];
  page.on('request', (request) => {
    paths.push(new URL(request.url()).pathname);
  });
  return paths;
}

const navLink = (page: Page, id: PageRouteId) =>
  page.getByRole('navigation', { name: en.shell.primaryNav }).getByRole('link', { name: en.shell.routes[id] });

test.describe('intent prefetch', () => {
  test.skip(TARGET === undefined || START === undefined, 'needs two tabs besides chat');

  test('hovering a nav item for 200 ms loads its chunk and data before the click; the page opens populated @skip-variants', async ({
    page,
    scenario,
    isMobile,
  }) => {
    test.skip(isMobile, 'hover is a pointer gesture: the touch case has its own test');
    if (TARGET === undefined || START === undefined) return;
    await connection(page, { effectiveType: '2g', saveData: false });
    const paths = requested(page);
    const chunk = routeChunk(TARGET);
    await scenario.goto(START);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(pageHeading(START));
    expect(paths, 'nothing loaded the hovered page before the hover').not.toContain(chunk);

    const link = navLink(page, TARGET);
    await link.hover();
    // The scenario itself: the pointer rests on the item for 200 ms (the prefetch starts after 80 ms of it). A
    // loaded engine runs that timer late, so the request is awaited while the pointer still rests there.
    await page.waitForTimeout(200);
    await expect
      .poll(() => paths, { message: 'the route chunk was requested during the hover, before any click' })
      .toContain(chunk);
    // Its data too: wait until the feature's prefetch has settled (the dev prefetch log).
    await page.waitForFunction(
      (route) => window.__app?.prefetchLog?.().some((entry) => entry.route === route && entry.kind === 'data') === true,
      TARGET,
    );
    expect(
      await page.evaluate(() => window.__app?.prefetchLog?.().filter((entry) => entry.outcome === 'failed')),
    ).toEqual([]);

    // From the click on, record whether the destination ever shows a loading state (its region or the route's).
    await page.evaluate(() => {
      const seen = { loading: false, what: '' };
      Object.assign(window, { __prefetchSeen: seen });
      new MutationObserver(() => {
        const busy = document.querySelector('main [data-state="loading"], main [role="progressbar"]');
        if (busy !== null && !seen.loading) {
          seen.loading = true;
          // What showed it, for the failure message: the element and the region it sits in.
          const region = busy.closest('[role="region"]');
          seen.what = `${busy.outerHTML.slice(0, 160)} in ${region?.getAttribute('aria-label') ?? region?.id ?? 'main'}`;
        }
      }).observe(document.body, { subtree: true, childList: true, attributes: true });
    });
    await link.click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(pageHeading(TARGET));
    await expect(page.locator('main [role="region"][data-state]').first()).toHaveAttribute(
      'data-state',
      /^(success|empty)$/,
    );
    const seen = await page.evaluate(
      () =>
        (window as unknown as { readonly __prefetchSeen: { readonly loading: boolean; readonly what: string } })
          .__prefetchSeen,
    );
    expect(seen.loading, `the primary query was already in the cache: no loading state (saw ${seen.what})`).toBe(false);
  });

  test('a save-data connection starts nothing, whatever the gesture @skip-variants', async ({
    page,
    scenario,
    isMobile,
  }) => {
    test.skip(isMobile, 'hover is a pointer gesture');
    if (TARGET === undefined || START === undefined) return;
    await connection(page, { effectiveType: '4g', saveData: true });
    const paths = requested(page);
    const chunk = routeChunk(TARGET);
    await scenario.goto(START);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(pageHeading(START));
    await navLink(page, TARGET).hover();
    await navLink(page, TARGET).focus();
    // Long enough for the 80 ms hover delay and the request it would start.
    await page.waitForTimeout(300);
    expect(paths).not.toContain(chunk);
    expect(await page.evaluate(() => window.__app?.prefetchLog?.() ?? [])).toEqual([]);
  });

  test('a touch on a tab starts its prefetch before the tap completes', async ({ page, scenario, isMobile }) => {
    test.skip(!isMobile, 'touch: the phone projects');
    if (START === undefined) return;
    await connection(page, { effectiveType: '2g', saveData: false });
    const paths = requested(page);
    await scenario.goto(START);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(pageHeading(START));
    // A destination the bottom bar shows (the rest sit in the More sheet).
    let target: PageRouteId | undefined;
    for (const id of NAV_ORDER) {
      if (id !== START && (await navLink(page, id).isVisible())) {
        target = id;
        break;
      }
    }
    if (target === undefined) throw new Error('no other tab in the bottom bar');
    const chunk = routeChunk(target);
    expect(paths).not.toContain(chunk);
    // touchstart alone: the finger is down, the tap (click) has not happened.
    await navLink(page, target).dispatchEvent('touchstart');
    await expect.poll(() => paths.includes(chunk)).toBe(true);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(pageHeading(START));
  });
});

test.describe('intent prefetch beyond links', () => {
  test('a "Go to" entry of the palette prefetches its page once the highlight rests on it @skip-variants', async ({
    page,
    scenario,
    shortcuts,
    isMobile,
  }) => {
    test.skip(!CAPABILITIES.commandPalette.enabled, 'the command palette is switched off');
    test.skip(isMobile, 'the shortcut opens it on desktop (phones: the header control, same palette)');
    if (TARGET === undefined || START === undefined) return;
    await connection(page, { effectiveType: '2g', saveData: false });
    const paths = requested(page);
    const chunk = routeChunk(TARGET);
    await scenario.goto(START);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(pageHeading(START));
    await shortcuts.press('Mod+K');
    const dialog = page.getByRole('dialog', { name: en.shell.palette.label });
    await expect(dialog).toBeVisible();
    // Typed once the search field has focus (it takes it as the dialog opens; keys sent before that go nowhere).
    await expect(dialog.getByRole('combobox', { name: en.shell.palette.label })).toBeFocused();
    // Typing highlights the best match: the target's "Go to" entry.
    await page.keyboard.type(en.shell.routes[TARGET]);
    const entry = dialog.getByRole('option', { name: fill(en.shell.commands.goTo, { page: en.shell.routes[TARGET] }) });
    await expect(entry).toHaveAttribute('data-highlighted', '');
    await page.waitForFunction(
      (route) => window.__app?.prefetchLog?.().some((log) => log.route === route && log.kind === 'data') === true,
      TARGET,
    );
    expect(paths, 'the route chunk was requested while the entry was highlighted').toContain(chunk);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(pageHeading(TARGET));
  });

  test('resting the pointer on a conversation fetches its messages before the click @skip-variants', async ({
    page,
    scenario,
    isMobile,
  }) => {
    test.skip(!featureEnabled('chat'), 'the chat feature is disabled in config/features.ts');
    test.skip(isMobile, 'hover is a pointer gesture (a touch starts it the same way, with the tap)');
    test.skip(
      !featureEnabled('chat') || !CAPABILITIES.messaging.enabled,
      'the row that prefetches is a messenger conversation',
    );
    await scenario.goto('chat');
    // A chat on sessions loads with its surface (its row prefetches nothing: ConversationList.tsx
    // prefetchConversation); a messenger conversation is the chat store's, so its row is the one that prefetches.
    const row = await revealConversation(page, /Alex Chen/);
    await expect(row).toBeVisible();
    expect(messageRequests(await requestLog(page)), 'no conversation is open yet').toEqual([]);
    await row.hover();
    // The prefetch starts after the hover delay (80 ms): before any click.
    await expect.poll(async () => messageRequests(await requestLog(page)).length).toBe(1);
    const [fetched] = messageRequests(await requestLog(page));
    const conversationId = (fetched?.params as { readonly conversationId: string }).conversationId;
    // Opening it uses that page: no second request for it. (An older page, `before` a cursor, may follow once the open
    // thread is shorter than the feed; that is the scroll-back loading, not a refetch of the prefetched page.)
    await row.click();
    await expect(page.locator('[role="feed"] > article').last()).toBeVisible();
    const newest = messageRequests(await requestLog(page), conversationId).filter(
      (entry) => (entry.params as { readonly query?: { readonly before?: string } }).query?.before === undefined,
    );
    expect(newest).toHaveLength(1);
  });
});
