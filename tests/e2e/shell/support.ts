/**
 * Shared bits for the shell e2e specs: catalog text (read from the copy modules, never retyped), the enabled
 * features and the sample pages derived from config/features.ts, and small page helpers. A feature's own page
 * matrix lives in its spec (`<id>.spec.ts`, built with ./route-states.ts), so removing a feature removes it.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { FEATURES } from '../../../config/features.ts';
import { WORKBENCH } from '../../../config/workbench.ts';
import { en } from '../../../src/copy/en/index.ts';
import { SETTINGS_PARAM, type PageRouteId } from '../../../src/app/route-paths.ts';
import type { GlobalState } from '../../../src/mocks/scenario.ts';
import { brand } from '../brand.ts';

export { en };

/** `{name}` placeholders filled like t() does (`{appName}` from the brand under test). */
export function fill(template: string, params: Readonly<Record<string, string | number>> = {}): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    if (name === 'appName') return brand.app.name;
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

/**
 * Whether a feature's manifest declares a tab. The manifests import their lazy route modules (TSX the e2e project
 * does not compile), so this reads `src/features/<id>/feature.ts` as text: a `nav: {` entry means a tab (the shape
 * `defineFeature` and `pnpm new:feature` write; tests/unit/shell/features.test.ts checks the real derivation).
 */
function hasTab(id: PageRouteId): boolean {
  const manifest = readFileSync(new URL(`../../../src/features/${id}/feature.ts`, import.meta.url), 'utf8');
  if (/^\s*nav:\s*\{/m.test(manifest)) return true;
  // A tab behind a switch: `...(CAPABILITIES.<group>.<key> ? { nav: { … } } : {})` (the Code tab).
  const gated = /\.\.\.\(\s*CAPABILITIES\.(\w+)\.(\w+)\s*\?\s*\{\s*nav:\s*\{/.exec(manifest);
  if (gated === null) return false;
  const [, group = '', key = ''] = gated;
  return (CAPABILITIES as unknown as Record<string, Record<string, unknown> | undefined>)[group]?.[key] === true;
}

/** Enabled features (config/features.ts) in nav order. */
export const ENABLED: readonly PageRouteId[] = FEATURES;

/** What the primary nav lists: the enabled features that have a tab, in config order. */
export const NAV_ORDER: readonly PageRouteId[] = ENABLED.filter(hasTab);

const manifestOf = (id: PageRouteId): string =>
  readFileSync(new URL(`../../../src/features/${id}/feature.ts`, import.meta.url), 'utf8');
/** A secondary destination (`nav.secondary`): in the account menu, not on the rail (A2.40). */
const isSecondary = (id: PageRouteId): boolean => /\bsecondary:\s*true\b/.test(manifestOf(id));
const isEnd = (id: PageRouteId): boolean => /\bend:\s*true\b/.test(manifestOf(id));

/**
 * What the RAIL lists (medium/expanded, A2.40): the primary places in config order, the `end` ones (the Lab) after
 * them. The bottom tabs (compact) list NAV_ORDER, the overflow under "More".
 */
export const RAIL_ORDER: readonly PageRouteId[] = [
  ...NAV_ORDER.filter((id) => !isSecondary(id) && !isEnd(id)),
  ...NAV_ORDER.filter((id) => !isSecondary(id) && isEnd(id)),
];

/**
 * The workbench modules config/workbench.ts places in their own tab (`'tab'`, e.g. Spending): each is a nav entry
 * of its own right after its owner's (src/app/workbench/synthesize.ts), titled by its module name. The owner is the
 * entry's `@feature` tag; the name is the catalog's `<namespace>.views.<module>`.
 */
const WORKBENCH_SOURCE = readFileSync(new URL('../../../config/workbench.ts', import.meta.url), 'utf8');
const ownerOfModule = (id: string): string | undefined =>
  new RegExp(String.raw`@feature (\w+)\s*\*\/\s*${id}:`).exec(WORKBENCH_SOURCE)?.[1];
const moduleTitle = (id: string): string | undefined => {
  for (const namespace of Object.values(en) as readonly unknown[]) {
    const views = (namespace as { readonly views?: Readonly<Record<string, unknown>> } | null)?.views;
    const title = views?.[id];
    if (typeof title === 'string') return title;
  }
  return undefined;
};
export const PROMOTED_TABS: readonly { readonly id: string; readonly owner: PageRouteId; readonly title: string }[] =
  Object.entries(WORKBENCH).flatMap(([id, placement]) => {
    const owner = ownerOfModule(id);
    const title = moduleTitle(id);
    if (
      placement !== 'tab' ||
      owner === undefined ||
      title === undefined ||
      !(ENABLED as readonly string[]).includes(owner)
    )
      return [];
    return [{ id, owner: owner as PageRouteId, title }];
  });

/** The nav's link names in an order of page ids, each promoted module's right after its owner's. */
const withPromoted = (order: readonly PageRouteId[]): readonly string[] =>
  order.flatMap((id) => [
    en.shell.routes[id],
    ...PROMOTED_TABS.filter((tab) => tab.owner === id).map((tab) => tab.title),
  ]);
/** The bottom tabs' link names (compact), in order: NAV_ORDER's pages with the promoted modules. */
export const NAV_TITLES: readonly string[] = withPromoted(NAV_ORDER);
/**
 * The rail's link names: the primary places in nav order, each promoted module right after its owner's place even
 * when the owner itself sits at the foot (`end`, the Lab: a promoted module is never `end`), then the `end` ones.
 */
export const RAIL_TITLES: readonly string[] = [
  ...NAV_ORDER.filter((id) => !isSecondary(id)).flatMap((id) => [
    ...(isEnd(id) ? [] : [en.shell.routes[id]]),
    ...PROMOTED_TABS.filter((tab) => tab.owner === id).map((tab) => tab.title),
  ]),
  ...NAV_ORDER.filter((id) => !isSecondary(id) && isEnd(id)).map((id) => en.shell.routes[id]),
];
/** The link names the primary nav shows on this page's layout. */
export const navTitlesOn = async (page: Page): Promise<readonly string[]> =>
  (await isCompact(page)) ? NAV_TITLES : RAIL_TITLES;

/**
 * Whether a feature ships in this build (config/features.ts): its specs skip themselves when it does not. A plain
 * string, so a spec that names another tab stays valid after `pnpm feature:remove` of that tab.
 */
export const featureEnabled = (id: string): boolean => (ENABLED as readonly string[]).includes(id);

/**
 * Which pages stand in for "any page" in shell specs that are about the shell, not a feature: plain strings (a
 * removed feature's id stays harmless here), preferred first. Chat has its own slice and layout, so never a sample.
 */
const SAMPLE_PREFERENCE: readonly string[] = ['workspace', 'dashboard'];
const sampleRank = (id: PageRouteId): number => {
  const rank = SAMPLE_PREFERENCE.indexOf(id);
  return rank === -1 ? SAMPLE_PREFERENCE.length : rank;
};

/**
 * Sample pages for shell specs, derived from config/features.ts: the enabled features except chat, preferred ones
 * first (then nav order). Disabling or removing a feature never breaks a spec that only needs "a page".
 */
export const SAMPLE_PAGES: readonly PageRouteId[] = RAIL_ORDER.filter((id) => id !== 'chat').toSorted(
  (a, b) => sampleRank(a) - sampleRank(b),
);

/** The page shell specs open when any page will do (chat when it is the only feature). */
export const SAMPLE_PAGE: PageRouteId = SAMPLE_PAGES[0] ?? 'chat';

const exactly = (texts: readonly string[]): RegExp =>
  new RegExp(`^(?:${texts.map((text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);

/**
 * A page's h1 as first opened: its route title, except chat (the sample page of a chat-only app), which titles its
 * new-chat view "New chat" where the conversation list sits beside it and "Chat" where the list is the page
 * (compact). Its tab and the document title use the route title (`en.shell.routes[id]`) either way. Always exact:
 * a plain string is a substring match, and "Code" matched the app's name in the sign-in page's own heading.
 */
export const pageHeading = (id: PageRouteId): RegExp =>
  id === 'chat' ? exactly([en.shell.routes.chat, en.chat.newChat.title]) : exactly([en.shell.routes[id]]);

/** SAMPLE_PAGE's h1 (pageHeading). */
export const SAMPLE_HEADING: RegExp = pageHeading(SAMPLE_PAGE);

/**
 * Goes to a nav destination by clicking it in the primary nav, through the compact "More" sheet when the bottom bar
 * has no room for it (more features than COMPACT_NAV_MAX_TABS).
 */
export async function clickNavDestination(page: Page, id: PageRouteId): Promise<void> {
  const nav = page.getByRole('navigation', { name: en.shell.primaryNav });
  // In a conversation or a code session a phone's bottom tabs step aside (A2.40): Back first, as a user would.
  if ((await isCompact(page)) && (await nav.count()) === 0) {
    await page
      .getByRole('button', { name: new RegExp(`^(${en.chat.thread.back}|${en.shell.back})$`) })
      .first()
      .click();
    await expect(nav).toBeVisible();
  }
  const link = nav.getByRole('link', { name: en.shell.routes[id] });
  if ((await link.count()) > 0) {
    await link.click();
    return;
  }
  // A secondary destination (A2.40) is in the rail's account menu on medium/expanded.
  if (!(await isCompact(page))) {
    await profileControl(page).click();
    await page.getByRole('menuitem', { name: en.shell.routes[id] }).click();
    return;
  }
  await nav.getByRole('button', { name: en.shell.navMore.label }).click();
  await page
    .getByRole('dialog', { name: en.shell.navMore.title })
    .getByRole('link', { name: en.shell.routes[id] })
    .click();
}

/** `?settings`: the settings dialog over whatever page the URL names (deep link; `scenario.goto`'s extra params). */
export const SETTINGS_QUERY: Readonly<Record<string, string>> = { [SETTINGS_PARAM]: '' };
/** The settings dialog open on one group (`?settings=<group>`), on every layout (a phone starts on the list otherwise). */
export const settingsQuery = (group: string): Readonly<Record<string, string>> => ({ [SETTINGS_PARAM]: group });

/** The settings dialog (named by its title). */
export const settingsDialog = (page: Page): Locator => page.getByRole('dialog', { name: en.shell.routes.settings });

/**
 * The signed-in user's picture, which opens settings: a NavAction at the rail's foot (medium/expanded) or an
 * AvatarButton at the page header's end (compact). Exactly one is on screen per layout: the one holding the user's
 * Avatar. (The compact "More" tab and the rail's Search and Notifications controls are NavActions too.)
 */
export const profileControl = (page: Page): Locator =>
  page
    .locator('[data-ui="nav-action"], [data-ui="avatar-button"]')
    .filter({ visible: true })
    .filter({ has: page.locator('[data-ui="avatar"]') });

/**
 * The rail's tools above the picture (capability `commandPalette`: Search; the bell is in the page header since
 * A2.40): NavActions too, so the rail holds this many of them besides the profile picture.
 */
export const RAIL_TOOLS = Number(CAPABILITIES.commandPalette.enabled);

/** Runs one item of the profile picture's account menu (A2.40: on compact it also holds Search and Help). */
export async function accountMenuItem(page: Page, name: string): Promise<void> {
  await expect(profileControl(page)).toHaveCount(1);
  await profileControl(page).click();
  await page.getByRole('menuitem', { name }).click();
}

/** Opens settings the way a user does (the profile picture's account menu, A2.40) and resolves with the dialog. */
/** A settings group (src/features/settings/settings-groups.ts), by the key of its copy. */
export type SettingsGroupKey = Exclude<keyof typeof en.settings.groups, 'label'>;

/**
 * Opens the settings dialog from the profile picture, then `group` when given: from the navigation where it sits
 * beside the groups, or from the phone's list of groups (the dialog starts there on a phone).
 */
export async function openSettings(page: Page, group?: SettingsGroupKey): Promise<Locator> {
  await expect(profileControl(page)).toHaveCount(1);
  await profileControl(page).click();
  await page.getByRole('menuitem', { name: en.shell.account.settings }).click();
  const dialog = settingsDialog(page);
  await expect(dialog).toBeVisible();
  if (group !== undefined) await openSettingsGroup(page, group);
  return dialog;
}

/** In the open settings dialog, opens one group (the navigation's row, or the phone's list row). */
export async function openSettingsGroup(page: Page, group: SettingsGroupKey): Promise<void> {
  const dialog = settingsDialog(page);
  const title = en.settings.groups[group].title;
  const nav = dialog.getByRole('navigation', { name: en.settings.groups.label });
  if ((await nav.count()) > 0) {
    await nav.getByRole('button', { name: title, exact: true }).click();
  } else {
    const back = dialog.getByRole('button', { name: en.settings.nav.back });
    if ((await back.count()) > 0) await back.click();
    await dialog
      .getByRole('list', { name: en.settings.groups.label })
      .getByRole('button', { name: title, exact: true })
      .click();
  }
  await expect(dialog.getByRole('region', { name: title, exact: true })).toBeVisible();
}

/**
 * When the page reloaded last had its first contentful paint (performance time), to check what was there before
 * anything was painted. Chromium and WebKit report it on every load. Firefox reports none for some reloads although
 * the page is painted (2 of 8 runs of the theme tests on a loaded rig, its LCP missing with it): there the paint
 * timing this check reads does not exist, so after a wait it answers null, says so in the report, and the caller
 * skips only that comparison.
 */
export async function firstContentfulPaint(page: Page, browserName: string): Promise<number | null> {
  const read = (): Promise<number | null> =>
    page.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null);
  try {
    await expect.poll(read, { timeout: browserName === 'firefox' ? 5_000 : 10_000 }).not.toBeNull();
  } catch (error) {
    if (browserName !== 'firefox') throw error;
    test.info().annotations.push({
      type: 'skipped check',
      description: 'Firefox reported no first-contentful-paint entry for this load: the before-first-paint check',
    });
    return null;
  }
  return read();
}

export const STATES: readonly GlobalState[] = ['loading', 'empty', 'error', 'populated'];
export const SCHEMES = ['light', 'dark'] as const;
export type Scheme = (typeof SCHEMES)[number];

/**
 * Re-asserts the emulated OS color scheme on the current document. The `colorScheme` context option alone
 * is not enough in Firefox: the app's `Cross-Origin-Opener-Policy: same-origin` header moves every
 * navigation into a new browsing-context group, and Playwright's Firefox emulation does not follow it
 * (the media query then reports the real default). A no-op in Chromium and WebKit.
 */
export async function reapplyScheme(page: Page, scheme: Scheme): Promise<void> {
  await page.emulateMedia({ colorScheme: scheme });
}

/** The document title the shell sets on the web. */
export const pageTitle = (page: string): string => fill(en.shell.pageTitle, { page });

/** How the browser resolves a CSS color (so brand colors in any syntax compare equal to computed styles). */
export function computedColor(page: Page, color: string): Promise<string> {
  return page.evaluate((value) => {
    const probe = document.createElement('div');
    probe.style.color = value;
    document.body.append(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();
    return resolved;
  }, color);
}

/** A length token resolved to CSS px in the page (rem tokens follow the root font size). */
export function tokenLength(page: Page, token: `--${string}`): Promise<number> {
  return page.evaluate((name) => {
    const probe = document.createElement('div');
    probe.style.position = 'absolute';
    probe.style.inlineSize = `var(${name})`;
    document.body.append(probe);
    const length = probe.getBoundingClientRect().width;
    probe.remove();
    return length;
  }, token);
}

/** Whether the page has the compact layout (full-bleed main over bottom tabs). */
export async function isCompact(page: Page): Promise<boolean> {
  return (await page.locator('html').getAttribute('data-layout')) === 'compact';
}

export interface ShellColors {
  /** The page colour: main's ground, the decorative layer under main (its floating panel, or the full page). */
  readonly page: string;
  /** The app frame (the shell's grid) around and between the panels. */
  readonly frame: string;
}

/** Computed backgrounds of main's ground (the element right before main) and of the app frame. */
export function shellColors(page: Page): Promise<ShellColors> {
  return page.locator('main').evaluate((main) => {
    const ground = main.previousElementSibling;
    if (ground?.getAttribute('aria-hidden') !== 'true') throw new Error('no decorative ground right before main');
    return {
      page: getComputedStyle(ground).backgroundColor,
      frame: getComputedStyle(main.parentElement ?? main).backgroundColor,
    };
  });
}

/**
 * What a scheme paints the shell with: the page is the brand background; around the floating panels
 * (medium/expanded) the frame is the sunken sky, while compact is full-bleed and the frame is the page colour.
 */
export async function expectedShellColors(page: Page, scheme: Scheme): Promise<ShellColors> {
  const sky = (await isCompact(page)) ? brand.color.bg[scheme] : brand.color.surfaceSunken[scheme];
  return { page: await computedColor(page, brand.color.bg[scheme]), frame: await computedColor(page, sky) };
}

/**
 * Shows one of the agent panel's sections (it is the chat alone otherwise): its tab when the column is wide, its entry
 * in the section menu when narrow. A no-op on a phone. `name` is the section's name as the tab or the menu item reads it.
 */
export async function openAgentSection(page: Page, name: string): Promise<void> {
  // The phone workspace stacks its sections above its own views (code.phone.spec.ts): nothing to open.
  if (await isCompact(page)) return;
  const tablist = page.getByRole('tablist', { name: en.code.agent.tabs.label });
  const menu = page.locator('[data-ui="panel-tabs-menu"] button');
  await expect(tablist.or(menu)).toBeVisible({ timeout: 20_000 });
  if ((await tablist.count()) > 0) {
    await tablist.getByRole('tab', { name: new RegExp(name, 'u') }).click();
    return;
  }
  await menu.click();
  await page.getByRole('menuitem', { name: new RegExp(name, 'u') }).click();
}
