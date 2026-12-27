/** Probes for the files feature (removed with it by `pnpm feature:remove files`). */
import { idOf, type Probes } from './types.ts';

export const filesProbes: Probes = {
  createFolder: {
    write: {
      body: () => ({ name: 'Conformance kit', parentId: null }),
      cleanup: { endpoint: 'deleteFile', path: (result) => ({ fileId: idOf(result) }) },
    },
  },
};
