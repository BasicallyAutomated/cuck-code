/** The card facts of a database, apart from the list (./DatabaseList.tsx), so that file exports components only. */
import { useQuery } from '@tanstack/react-query';
import type { LinkedDatabase } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { useCopy } from '../../../copy/index.ts';
import type { MetaItem } from '@cuckcode/ui';
import { machinesQuery } from '../queries.ts';

/** Where a database lives, as card facts: its file, or its machine and folder and the credential it connects with. */
export function useDatabaseFacts(fetchMachines: boolean): (database: LinkedDatabase) => MetaItem[] {
  const t = useCopy();
  const { api } = useServices();
  const machines = useQuery({ ...machinesQuery(api), enabled: fetchMachines });
  return (database) => {
    if (database.engine === 'sqlite') {
      return database.filePath === null ? [] : [{ id: 'file', label: database.filePath, icon: 'fileData', mono: true }];
    }
    // Connection details reach managers only (null otherwise): a fact shows only when the answer holds it.
    const machine =
      database.machineId === null
        ? database.canManage
          ? t('databases.machineMissing')
          : null
        : (machines.data?.machines.find((entry) => entry.id === database.machineId)?.name ?? database.machineId);
    return [
      ...(machine === null ? [] : [{ id: 'machine', label: machine, icon: 'server' as const }]),
      ...(database.machineFolder === null
        ? []
        : [{ id: 'folder', label: database.machineFolder, icon: 'folder' as const, mono: true }]),
      ...(database.credentialName === null
        ? []
        : [
            {
              id: 'credential',
              label: t('databases.credential', { name: database.credentialName }),
              icon: 'apiKey' as const,
            },
          ]),
    ];
  };
}
