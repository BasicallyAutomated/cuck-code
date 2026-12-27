/**
 * The Lab as a workbench host in a test: its page at `/lab/:module?` (its navigation in a sidebar slot) with the
 * modules a test places, for tests/unit/workbench/harness.tsx; and the lab feature's own modules all placed in it.
 */
import { paths } from '../../../../src/app/route-paths.ts';
import type { PlacedModule } from '../../../../src/app/workbench/placement.ts';
import { LabPage } from '../../../../src/features/lab/LabPage.tsx';
import { LAB_MODULES } from '../../../../src/features/lab/modules.ts';
import type { HostPage } from '../../workbench/harness.tsx';
import { WithShellSlots } from '../../workbench/shell-slots.tsx';
import { placeAll } from '../../workbench/support.ts';

/** The lab feature's modules, every one placed in the Lab. */
export const LAB = placeAll([{ owner: 'lab', modules: LAB_MODULES }], 'lab');

export const labPage = (workbench: readonly PlacedModule[]): HostPage => ({
  path: `${paths.route('lab')}/:module?`,
  element: (
    <WithShellSlots>
      <LabPage workbench={workbench} />
    </WithShellSlots>
  ),
});
