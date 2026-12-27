/**
 * Probes for the apps feature (removed with it by `pnpm feature:remove apps`): with `--writes`, a small block app is
 * created and deleted again (a document a server must accept: the contract's own validator is its rule).
 */
import { idOf, type Probes } from './types.ts';

export const appsProbes: Probes = {
  getAppStorage: {
    skip: 'needs a code app that declared the storage permission (the first listed app may not; the bridge tests cover it)',
  },
  createApp: {
    write: {
      body: () => ({
        title: 'Conformance kit: an app it deletes',
        description: 'Created by check:backend.',
        document: {
          schemaVersion: 1,
          kind: 'blocks',
          collections: [{ id: 'notes', label: 'Notes', fields: [{ id: 'text', label: 'Text', type: 'text' }] }],
          blocks: [{ id: 'hello', type: 'text', text: 'Hello from the conformance kit.' }],
        },
      }),
      cleanup: { endpoint: 'deleteApp', path: (result) => ({ appId: idOf(result) }) },
    },
  },
};
