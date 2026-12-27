/**
 * L.11 (strip step 5): with the frontend groups removed, every place the app links to still has a route. Every nav
 * entry, every command, every workbench module's address and every deep link a shipped feature declares resolves to
 * a kept route of the real route table (never the catch-all not-found page), in builds with and without dev
 * surfaces; the settings sections it lists are all kept ones. The negative control: each removed group's old
 * addresses (`/admin`, `/developers`, `/sign-in`, `/legal/terms`…) resolve to the not-found page.
 */
import { matchRoutes, type RouteObject } from 'react-router';
import { describe, expect, it } from 'vitest';
import { CAPABILITIES, REMOVED_GROUPS } from '../../../config/capabilities.ts';
import { WORKBENCH, type WorkbenchPlacement } from '../../../config/workbench.ts';
import { linkUrl } from '../../../src/app/deep-links/router.ts';
import { featureLinks } from '../../../src/app/deep-links/links.ts';
import { appFeatures } from '../../../src/app/features/registry.ts';
import { buildRoutes, NOT_FOUND_ROUTE_ID } from '../../../src/app/router.tsx';
import { ROUTE_SEGMENTS } from '../../../src/app/routes.ts';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';
import { moduleAddress } from '../../../src/app/workbench/addresses.ts';

/** The deepest route a path lands on (its id), or null when nothing matches at all. */
function landing(routes: readonly RouteObject[], to: string): string | null {
  const { pathname } = new URL(to, 'https://app.example.test');
  const matches = matchRoutes([...routes], pathname);
  return matches?.at(-1)?.route.id ?? null;
}

/** Every in-app address the app hands out (nav, commands, workbench modules, deep links), with where it came from. */
function addresses(devSurfaces: boolean): readonly (readonly [string, string])[] {
  const features = appFeatures(undefined, devSurfaces);
  const sample = (names: readonly string[]): Readonly<Record<string, string>> =>
    Object.fromEntries(names.map((name) => [name, `sample-${name}`]));
  return [
    ...features.nav.map((entry) => [`nav ${entry.id}`, entry.to] as const),
    ...features.commands.map((command) => [`command ${command.id}`, command.action.to] as const),
    ...features.workbench.map((placed) => [`workbench ${placed.module.id}`, moduleAddress(placed)] as const),
    ...featureLinks().map((link) => [`link ${link.kind}`, link.to(sample(link.params))] as const),
    // The external `/l/<kind>/…` addresses exist only while `reach.deepLinks` is on (its route and its Copy link).
    ...(CAPABILITIES.reach.deepLinks
      ? featureLinks().map(
          (link) =>
            [
              `deep link ${link.kind}`,
              linkUrl(
                link.kind,
                link.params.map((name) => `sample-${name}`),
                { origin: 'https://app.example.test' },
              ),
            ] as const,
        )
      : []),
  ];
}

describe.each([false, true])('no dead links (dev surfaces: %s)', (devSurfaces) => {
  const routes = buildRoutes(devSurfaces);
  const all = addresses(devSurfaces);

  it('it really looked: nav entries, commands, workbench modules and deep links', () => {
    for (const kind of [
      'nav',
      'command',
      // A chat-only app (every module's owner removed) has no workbench modules to link to.
      ...(Object.values<WorkbenchPlacement>(WORKBENCH).some((placement) => placement !== 'off') ? ['workbench'] : []),
      'link',
      ...(CAPABILITIES.reach.deepLinks ? ['deep link'] : []),
    ]) {
      expect(
        all.some(([from]) => from.startsWith(`${kind} `)),
        kind,
      ).toBe(true);
    }
  });

  it.each(all)('%s (%s) lands on a kept route', (_from, to) => {
    const id = landing(routes, to);
    expect(id).not.toBeNull();
    expect(id).not.toBe(NOT_FOUND_ROUTE_ID);
  });
});

describe('the removed groups left nothing to link to', () => {
  const routes = buildRoutes(true);
  const removedRoutes = Object.values(REMOVED_GROUPS).flatMap((group) => group.routes);

  it('no removed route id is a segment any more', () => {
    for (const id of removedRoutes) expect(Object.hasOwn(ROUTE_SEGMENTS, id), id).toBe(false);
  });

  // NEGATIVE CONTROL: the matcher can fail. Each group's old addresses are the not-found page now.
  it.each([
    '/admin',
    '/admin?section=governance',
    '/developers?view=keys',
    '/sign-in',
    '/sign-up',
    '/forgot-password',
    '/reset-password',
    '/verify-email',
    '/welcome',
    '/legal/terms',
    '/account-deletion',
  ])('%s is the not-found page', (to) => {
    expect(landing(routes, to)).toBe(NOT_FOUND_ROUTE_ID);
  });

  it('no address the app hands out starts with a removed segment', () => {
    const removed = ['admin', 'developers', 'sign-in', 'sign-up', 'legal', 'account-deletion', 'welcome'];
    for (const [from, to] of [...addresses(false), ...addresses(true)]) {
      const first = new URL(to, 'https://app.example.test').pathname.split('/')[1] ?? '';
      expect(removed, `${from}: ${to}`).not.toContain(first);
    }
  });

  it('the shell settings sections are kept ones (none of a removed group)', () => {
    const ids = SHELL_SETTINGS_SECTIONS.map((section) => section.id);
    for (const gone of [
      'shell-organisation',
      'reach-push',
      'reach-preferences',
      'security-two-factor',
      'privacy-choices',
      'devices',
      'developers-mcp',
    ]) {
      expect(ids).not.toContain(gone);
    }
    expect(ids).toContain('mcp-connections');
    expect(ids).toContain('governance');
  });
});
