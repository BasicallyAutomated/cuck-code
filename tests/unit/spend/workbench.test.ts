/**
 * Where Spending lives in this build (config/workbench.ts: `spend: 'tab'`): a workbench module of the Lab placed in
 * its own tab, with a route at /spend, a rail entry with its icon, a "Go to" command, and a place in "More" on
 * phones whenever the bottom bar is full. Its own params are its URL state, none of them a host's.
 */
import { describe, expect, it } from 'vitest';
import { COMPACT_NAV_MAX_TABS } from '../../../config/features.ts';
import { WORKBENCH } from '../../../config/workbench.ts';
import { splitCompactNav } from '../../../src/app/features/derive.ts';
import { APP_FEATURES } from '../../../src/app/features/registry.ts';
import { spendPath } from '../../../src/app/spend/link.ts';
import { SPEND_PARAMS } from '../../../src/app/spend/params.ts';
import { WORKBENCH_HOST_PARAMS } from '../../../src/app/workbench/addresses.ts';
import { APP_WORKBENCH } from '../../../src/app/workbench/hosts.ts';

describe('the Spending tab', () => {
  it('is the Lab’s module, placed in its own tab', () => {
    expect(WORKBENCH.spend).toBe('tab');
    const placed = APP_WORKBENCH.find((module) => module.module.id === 'spend');
    expect(placed?.placement).toBe('tab');
    expect(placed?.owner).toBe('lab');
    expect(placed?.module.icon).toBe('routeSpend');
    expect(placed?.module.titleKey).toBe('spend.views.spend');
  });

  it('has a route, a rail entry and a "Go to" command at /spend', () => {
    expect(APP_FEATURES.routes.some((route) => route.id === 'spend')).toBe(true);
    const entry = APP_FEATURES.nav.find((nav) => nav.id === 'spend');
    expect(entry).toMatchObject({ to: '/spend', icon: 'routeSpend', titleKey: 'spend.views.spend' });
    const goTo = APP_FEATURES.commands.find((command) => command.id === 'spend.goTo');
    expect(goTo?.action).toEqual({ kind: 'navigate', to: '/spend' });
    expect(spendPath({ limit: 'l1' })).toBe('/spend?limit=l1');
  });

  it('goes into "More" on phones when the bottom bar is full', () => {
    const nav = APP_FEATURES.nav.filter((entry) => !entry.secondary);
    const split = splitCompactNav(nav, COMPACT_NAV_MAX_TABS);
    if (nav.length > COMPACT_NAV_MAX_TABS) expect(split.more.map((entry) => entry.id)).toContain('spend');
    // With exactly five others, it is the sixth: always in More (the negative control: a bar with room keeps it).
    const five = nav.filter((entry) => entry.id !== 'spend').slice(0, COMPACT_NAV_MAX_TABS);
    const spend = nav.find((entry) => entry.id === 'spend');
    expect(spend).toBeDefined();
    if (spend === undefined) return;
    expect(splitCompactNav([...five, spend], COMPACT_NAV_MAX_TABS).more).toContain(spend);
    expect(splitCompactNav([five[0] ?? spend, spend], COMPACT_NAV_MAX_TABS).tabs).toContain(spend);
  });

  it('keeps its state in params of its own', () => {
    for (const param of SPEND_PARAMS) expect(WORKBENCH_HOST_PARAMS).not.toContain(param);
  });
});
