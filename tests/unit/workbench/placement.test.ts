/**
 * Placement resolution and addresses (src/app/workbench), on SYNTHETIC modules (./fixtures.ts): where each module
 * shows given its placement and the hosts that ship, where it lives (its address), where an old address sends the
 * user, the dev/e2e override; then the real modules' own rules (every module listed once, its params never a
 * host's), read generically from the registry.
 */
import { describe, expect, it } from 'vitest';
import { WORKBENCH } from '../../../config/workbench.ts';
import { FEATURE_REGISTRY } from '../../../src/app/features/registry.ts';
import { paths } from '../../../src/app/route-paths.ts';
import {
  findRequested,
  moduleAddress,
  modulesOn,
  redirectFor,
  WORKBENCH_HOST_PARAMS,
} from '../../../src/app/workbench/addresses.ts';
import { inLabOrder, WORKBENCH_GROUPS } from '../../../src/app/workbench/groups.ts';
import { applyPlacementOverride } from '../../../src/app/workbench/override.ts';
import { placeModules, resolvePlacement, type PlacedModule } from '../../../src/app/workbench/placement.ts';
import {
  ALPHA,
  ALPHA_MODULES,
  fixtureModule,
  fixturePlacements,
  LAB,
  LAB_MODULES,
  moduleId,
  type FixtureModuleName,
} from './fixtures.ts';
import { BOTH_HOSTS } from './support.ts';

type Placement = Parameters<typeof fixturePlacements>[0];

const place = (overrides: Partial<Record<FixtureModuleName, Placement>>, hosts = BOTH_HOSTS) =>
  placeModules([ALPHA_MODULES, LAB_MODULES], {
    placements: fixturePlacements('lab', overrides),
    hosts,
    devSurfaces: true,
  });

const where = (placed: readonly PlacedModule[]) => Object.fromEntries(placed.map((p) => [p.module.id, p.placement]));
const ids = (placed: readonly PlacedModule[]) => placed.map((p) => p.module.id);

describe('resolvePlacement', () => {
  it('honours every placement while its host ships', () => {
    for (const wanted of ['lab', 'tab', 'settings', 'admin', 'owner'] as const) {
      expect(resolvePlacement(wanted, ALPHA, BOTH_HOSTS)).toBe(wanted);
    }
    expect(resolvePlacement('off', ALPHA, BOTH_HOSTS)).toBeNull();
  });

  it('falls back to the owner page when the Lab or the admin console does not ship', () => {
    const none = { lab: false, admin: false };
    expect(resolvePlacement('lab', ALPHA, none)).toBe('owner');
    expect(resolvePlacement('admin', ALPHA, none)).toBe('owner');
    // The Lab's own modules: their owner page IS the Lab.
    expect(resolvePlacement('owner', LAB, BOTH_HOSTS)).toBe('lab');
    expect(resolvePlacement('admin', LAB, { lab: true, admin: false })).toBe('lab');
  });
});

describe('placeModules', () => {
  it('places each contributed module once, in placement-list order, leaving out `off`', () => {
    const placed = place({ drafts: 'tab', notes: 'settings', meter: 'off' });
    expect(where(placed)).toEqual({ drafts: 'tab', notes: 'settings', debug: 'lab' });
    expect(ids(placed)).toEqual(['drafts', 'notes', 'debug']);
    expect(placed.find((p) => p.module.id === moduleId('notes'))?.owner).toBe(ALPHA);
  });

  it('drops dev-only modules without dev surfaces', () => {
    const placed = placeModules([LAB_MODULES], {
      placements: fixturePlacements('lab'),
      hosts: BOTH_HOSTS,
      devSurfaces: false,
    });
    expect(ids(placed)).toEqual(['meter']);
  });

  it('refuses a module contributed twice or one the placement list does not name', () => {
    expect(() =>
      placeModules([ALPHA_MODULES, { owner: LAB, modules: [fixtureModule('notes')] }], {
        placements: fixturePlacements('lab'),
        hosts: BOTH_HOSTS,
        devSurfaces: true,
      }),
    ).toThrow(/contributed twice/);
    expect(() =>
      placeModules([ALPHA_MODULES], {
        placements: { [moduleId('drafts')]: 'lab' },
        hosts: BOTH_HOSTS,
        devSurfaces: true,
      }),
    ).toThrow(/no line in config\/workbench.ts/);
  });

  it('orders the Lab by group, then by placement-list order', () => {
    const placed = inLabOrder(modulesOn(place({}), { kind: 'lab' }));
    const groups = WORKBENCH_GROUPS.map((group) => group.id as string);
    const indexes = placed.map((p) => groups.indexOf(p.module.group));
    expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
    expect(ids(placed)).toEqual(['drafts', 'notes', 'meter', 'debug']);
  });
});

describe('addresses', () => {
  const at = (name: FixtureModuleName, placement: Placement) => {
    const found = place({ [name]: placement }).find((p) => p.module.id === moduleId(name));
    if (found === undefined) throw new Error(`${name} not placed`);
    return found;
  };

  it('gives each placement its address, with the module’s own params', () => {
    expect(moduleAddress(at('notes', 'lab'))).toBe('/lab/notes');
    expect(moduleAddress(at('notes', 'owner'))).toBe('/alpha?view=notes');
    expect(moduleAddress(at('notes', 'tab'))).toBe('/notes');
    expect(moduleAddress(at('notes', 'settings'))).toBe(`${paths.home()}?settings=workbench-notes`);
    expect(moduleAddress(at('notes', 'admin'))).toBe('/admin?section=notes');
    expect(moduleAddress(at('drafts', 'lab'), { new: '' })).toBe('/lab/drafts?new');
    // A host's addressing params never travel.
    expect(moduleAddress(at('notes', 'tab'), new URLSearchParams('view=notes&noteId=n1&section=x'))).toBe(
      '/notes?noteId=n1',
    );
  });

  it('redirects an old address to where the module lives now, and leaves a current one alone', () => {
    const placed = place({ notes: 'tab' });
    const owner = { kind: 'owner', owner: ALPHA } as const;
    expect(redirectFor(placed, owner, 'notes', new URLSearchParams('view=notes&noteId=n1'))).toBe('/notes?noteId=n1');
    expect(redirectFor(placed, { kind: 'lab' }, 'notes')).toBe('/notes');
    expect(redirectFor(placed, { kind: 'admin' }, 'notes')).toBe('/notes');
    expect(redirectFor(placed, { kind: 'tab', id: moduleId('notes') }, 'notes')).toBeNull();
    expect(redirectFor(placed, { kind: 'lab' }, 'drafts')).toBeNull();
    // Unknown, or no request: the host shows its first module.
    expect(redirectFor(placed, { kind: 'lab' }, 'nope')).toBeNull();
    expect(redirectFor(placed, { kind: 'lab' }, null)).toBeNull();
  });

  it('follows a renamed view of the host’s own', () => {
    const placed = place({});
    expect(findRequested(placed, { kind: 'lab' }, 'gauge')?.module.id).toBe(moduleId('meter'));
    expect(redirectFor(placed, { kind: 'lab' }, 'gauge')).toBe('/lab/meter');
    // Another owner's page does not answer to the Lab's old names.
    expect(findRequested(placed, { kind: 'owner', owner: ALPHA }, 'gauge')).toBeUndefined();
  });
});

describe('applyPlacementOverride (dev and e2e builds)', () => {
  it('moves the listed modules for one page load and ignores what it does not know', () => {
    const base = fixturePlacements('lab');
    const next = applyPlacementOverride(base, '?workbench=drafts:tab,notes:settings,nope:tab,meter:sideways');
    expect(next[moduleId('drafts')]).toBe('tab');
    expect(next[moduleId('notes')]).toBe('settings');
    expect(next[moduleId('meter')]).toBe('lab');
    expect(Object.keys(next)).toEqual(Object.keys(base));
    expect(applyPlacementOverride(base, '')).toBe(base);
  });
});

describe('the shipped modules', () => {
  const contributed = Object.values(FEATURE_REGISTRY).flatMap((manifest) => manifest.workbench ?? []);

  it('each have one line in config/workbench.ts', () => {
    const shipped = contributed.map((m) => m.id);
    expect(new Set(shipped).size).toBe(shipped.length);
    for (const id of shipped) expect(Object.keys(WORKBENCH)).toContain(id);
  });

  it('keep their state in params of their own, never a host’s', () => {
    for (const m of contributed) {
      for (const param of m.params ?? []) expect(WORKBENCH_HOST_PARAMS).not.toContain(param);
      for (const command of m.commands ?? []) {
        for (const key of Object.keys(command.params ?? {})) expect(m.params ?? []).toContain(key);
      }
    }
  });
});
