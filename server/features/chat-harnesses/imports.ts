/**
 * `listHarnessImportSources` (src/api/contract/chat-harnesses.ts): every coding app a project can be imported from,
 * each a registered `HarnessImportProvider` asked what it keeps on this machine, and every id of
 * HARNESS_IMPORT_SOURCE_IDS with none listed as `not-built`. A provider that fails to read its own storage is listed
 * unavailable with why; it never fails the list.
 */
import {
  HARNESS_IMPORT_SOURCE_IDS,
  type HarnessImportSource,
  type HarnessImportSourceList,
} from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { harnessImportProvider } from './registry.ts';

const NAMES = { opencode: 'OpenCode', codex: 'Codex' } as const;

export async function listHarnessImportSources(services: AppServices): Promise<HarnessImportSourceList> {
  const sources = await Promise.all(
    HARNESS_IMPORT_SOURCE_IDS.map(async (id): Promise<HarnessImportSource> => {
      const provider = harnessImportProvider(id);
      if (provider === null)
        return {
          id,
          name: NAMES[id],
          storage: null,
          availability: {
            state: 'unavailable',
            reason: 'not-built',
            detail: `Importing from ${NAMES[id]} is not in this build yet.`,
          },
          projects: [],
        };
      try {
        return { id, name: provider.name, ...(await provider.discover(services)) };
      } catch (error) {
        services.log.warn({ err: error, source: id }, 'chat-harnesses: an import source could not be read');
        return {
          id,
          name: provider.name,
          storage: null,
          availability: {
            state: 'unavailable',
            reason: 'off',
            detail: `${provider.name}'s storage on this machine could not be read.`,
          },
          projects: [],
        };
      }
    }),
  );
  return { sources };
}
