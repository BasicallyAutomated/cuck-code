/**
 * What the assistant remembers about one machine (cc/memlane): the machine's profile (what it is, how it is reached,
 * its quirks, written from its notes) and the notes themselves, with the shared notes list (src/app/memory) in its
 * `machine` mode: add, edit, pin, forget. Behind a disclosure, loaded only when opened (the list carries its own tabs,
 * history dialog and forms). The server decides who may see a machine's notes: whoever may use the machine.
 */
import { lazy, Suspense } from 'react';
import { Disclosure, Spinner } from '@cuckcode/ui';
import { useCopy } from '../../../copy/index.ts';

const MemoryNotes = lazy(() =>
  import('../../../app/memory/MemoryNotes.tsx').then((module) => ({ default: module.MemoryNotes })),
);

export function MachineMemory({ machineId }: { readonly machineId: string }) {
  const t = useCopy();
  return (
    <Disclosure showLabel={t('machines.memory.show')} hideLabel={t('machines.memory.hide')} lazy>
      <Suspense fallback={<Spinner label={t('memory.notes.region.machine')} />}>
        <MemoryNotes mode="machine" machineId={machineId} />
      </Suspense>
    </Disclosure>
  );
}
