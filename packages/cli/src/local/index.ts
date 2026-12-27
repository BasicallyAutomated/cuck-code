/**
 * `--server local` (A2.2): the SDK transport whose backend is the agent runtime in this process (./backend.ts) over
 * the state folder's SQLite file (./store.ts) and the vendor key from the environment (./model.ts).
 *
 *   <PREFIX>_ANTHROPIC_API_KEY (or ANTHROPIC_API_KEY)   the key, read once and held in memory
 *   ANTHROPIC_BASE_URL                                  a compatible gateway (default: the vendor's API)
 */
import { randomUUID } from 'node:crypto';
import type { Transport } from '../../../sdk/src/client.ts';
import type { DeltaPortMessage } from '../../../../src/workers/markdown/protocol.ts';
import { envName } from '../brand.ts';
import { LocalBackend } from './backend.ts';
import { localDbOf } from './migrate.ts';
import { localModelPort } from './model.ts';
import { LocalStore } from './store.ts';

/** What `server` names to run here instead of on a hub. */
export const LOCAL_SERVER = 'local';

export interface LocalTransportOptions {
  readonly stateDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The project folder and its data folder's name: the sessions go through its folder gate (./project-folder.ts). */
  readonly project?: { readonly folder: string; readonly dataFolder: string; readonly allowOutsideWrites: boolean };
}

/** The key local mode uses, or null when none is set (the caller says how to set one). */
export function localKeyOf(env: Readonly<Record<string, string | undefined>>): string | null {
  const key = env[envName('ANTHROPIC_API_KEY')] ?? env['ANTHROPIC_API_KEY'] ?? '';
  return key.trim() === '' ? null : key.trim();
}

export { localDbOf };

export function localTransport(options: LocalTransportOptions, apiKey: string): Transport {
  let deltas: (message: DeltaPortMessage) => void = () => undefined;
  const store = LocalStore.open(localDbOf(options.stateDir), randomUUID);
  const baseUrl = options.env['ANTHROPIC_BASE_URL'];
  const model = localModelPort({
    apiKey,
    ...(baseUrl === undefined || baseUrl === '' ? {} : { baseUrl }),
    record: (row) => {
      store.recordCall(row);
    },
  });
  const backend = new LocalBackend({
    store,
    model,
    deltas: (message) => {
      deltas(message);
    },
    ...(options.project === undefined
      ? {}
      : {
          folders: {
            projectFolder: options.project.folder,
            dataFolder: options.project.dataFolder,
            stateDir: options.stateDir,
            mayWriteOutside: () => Promise.resolve(options.project?.allowOutsideWrites ?? false),
          },
        }),
  });
  return {
    backend,
    connectEvents: () => undefined,
    connectDeltas: (sink) => {
      deltas = sink;
    },
  };
}
