/**
 * The fleet feature's manifest: the Machines page (`fleet` and `fleet/:machineId`, one page), its tab (this app's admins,
 * and the people with machines assigned to them) and the `machine/<id>` deep link. Enable, disable or reorder it in
 * config/features.ts.
 */
import { defineFeature, defineLink } from '../../app/features/manifest.ts';
import { adminsOrMachineHolders, askerIsAdmin } from '../../app/shell/account/admins-only.ts';
import { MACHINE_PARAM, machinePath } from './params.ts';
import { fleetQuery, machinesQuery } from './queries.ts';

export const feature = defineFeature({
  id: 'fleet',
  // Its catalogs (src/copy/en/fleet.ts, a paired machine's src/copy/en/machines.ts, and the device working trees'
  // src/copy/en/worktrees.ts) load with its code, not at start-up.
  copy: () =>
    Promise.all([
      import('../../copy/en/fleet.ts'),
      import('../../copy/en/machines.ts'),
      import('../../copy/en/fleetPolicy.ts'),
      import('../../copy/en/mergeChecks.ts'),
      import('../../copy/en/worktrees.ts'),
    ]).then(([fleet, machines, fleetPolicy, mergeChecks, worktrees]) => ({
      ...fleet,
      ...machines,
      ...fleetPolicy,
      ...mergeChecks,
      ...worktrees,
    })),
  routes: [
    { id: 'fleet', titleKey: 'shell.routes.fleet', load: () => import('./route.tsx'), optionalParam: MACHINE_PARAM },
  ],
  // This app's admins (2026-12-04, decision 4), and the people with machines assigned to them, who see only theirs
  // (accounts phase 5, 2026-12-06): anyone else has no tab, and its page answers not-found; someone whose last
  // machine was unassigned (it had been theirs on this device) is told they have none now, with a way back to Code.
  nav: {
    icon: 'server',
    titleKey: 'shell.routes.fleet',
    navPriority: 10,
    shown: adminsOrMachineHolders,
    notShown: {
      when: (access) => access.hadMachines === true,
      icon: 'server',
      headingKey: 'shell.notShown.machines.heading',
      descriptionKey: 'shell.notShown.machines.description',
      back: 'code',
    },
  },
  // Deep links (capability `reach.deepLinks`): `machine/<id>`, open on the Machines page.
  links: [defineLink({ kind: 'machine', params: ['machineId'], to: (v) => machinePath(v.machineId) })],
  // The board is an admin's (anyone else's request is refused): someone with machines warms their list instead.
  prefetch: ({ queryClient, api }) =>
    askerIsAdmin(queryClient) ? queryClient.query(fleetQuery(api)) : queryClient.query(machinesQuery(api)),
});
