/**
 * workbench:place — moves a workbench module: sets its line in config/workbench.ts to the placement given (only that
 * line changes, plus the design bible's generated table of modules) and says where the module lives now. Old
 * addresses keep working (they redirect: src/app/workbench/addresses.ts), so a move needs no other edit. Placements:
 * lab, owner, tab, settings, admin, off (docs/recipes/add-a-workbench-module.md › Move a module).
 *
 * A placement whose host does not ship (the Lab or the admin console not in config/features.ts) is written as asked
 * and noted: the module shows on its owner's page until the host ships.
 *
 * Usage: pnpm workbench:place <module> <placement>
 */
import { parseArgs } from 'node:util';
import { FILES } from './new-feature.ts';
import { runMain } from './lib/io.ts';
import { GenError } from './lib/names.ts';
import { Plan } from './lib/plan.ts';
import { stringArrayItems } from './lib/text.ts';
import {
  isPlacement,
  PLACEMENTS,
  refreshWorkbenchRegion,
  withPlacement,
  WORKBENCH_FILE,
  workbenchEntry,
  type Placement,
} from './lib/workbench.ts';

export const USAGE = `Usage: pnpm workbench:place <module> <${PLACEMENTS.join('|')}>`;

/** Where the module lives at `placement` (what the app's addresses say: src/app/workbench/addresses.ts). */
function whereItLives(id: string, owner: string | null, placement: Placement): string {
  switch (placement) {
    case 'lab':
      return `a section of the Lab, /lab/${id}`;
    case 'owner':
      return owner === null ? 'its owner’s page' : `a view of its owner’s page, /${owner}?view=${id}`;
    case 'tab':
      return `its own tab, /${id}`;
    case 'settings':
      return `a section of the settings dialog, ?settings=workbench-${id}`;
    case 'admin':
      return `a section of the admin console, /admin?section=${id}`;
    case 'off':
      return 'nowhere: not built (its code, chunks and requests drop out)';
  }
}

export function planPlacement(plan: Plan, id: string, placement: string): void {
  if (!isPlacement(placement)) throw new GenError(`unknown placement '${placement}'. ${USAGE}`);
  const entry = workbenchEntry(plan.read(WORKBENCH_FILE), id);
  if (entry.placement === placement) {
    plan.note(`${id} is already placed '${placement}' (${WORKBENCH_FILE}): nothing to change.`);
    return;
  }
  plan.edit(WORKBENCH_FILE, (text) => withPlacement(text, id, placement));
  refreshWorkbenchRegion(plan);
  plan.note(`${id}: '${entry.placement}' → '${placement}': ${whereItLives(id, entry.feature, placement)}.`);
  const features = stringArrayItems(plan.read(FILES.features), 'FEATURES', FILES.features);
  for (const host of ['lab', 'admin'] as const) {
    if (placement === host && !features.includes(host)) {
      plan.note(`The ${host} feature is not in config/features.ts: ${id} shows on its owner’s page until it ships.`);
    }
  }
  if (placement === 'owner' && entry.feature === 'lab') {
    plan.note(`${id} belongs to the Lab: its owner’s page is the Lab.`);
  }
  plan.note('Old addresses redirect to the new one; run pnpm verify (the e2e placement spec covers each placement).');
}

async function main(argv: readonly string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { help: { type: 'boolean', default: false } },
  });
  const [id, placement, ...extra] = positionals;
  if (values.help || id === undefined || placement === undefined || extra.length > 0) {
    process.stdout.write(`${USAGE}\n`);
    process.exitCode = values.help ? 0 : 1;
    return;
  }
  const plan = new Plan();
  planPlacement(plan, id, placement);
  await plan.commit();
}

if (import.meta.main) runMain('workbench:place', main);
