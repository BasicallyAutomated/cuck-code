/**
 * Blocks first (A2d.3; DESIGN.md § Legacy project import, step 2): the importer chooses what a project is kept from
 * (AI vendors, web search, domains, package registries) on the form, BEFORE any AI runs, so a sensitive project never
 * reaches a vendor it should not.
 *
 *  - The request keeps the choice on the project's item (`chosenBlocks`: the HTTP schema already checked each value
 *    with the blocks' one grammar; here they are only de-duplicated).
 *  - The job saves them as the project's own blocks (`saveChosenBlocks`, through the governance API's `saveBlocks`)
 *    before it fetches a single file: added to what the project has, never replacing it, and only once (a resumed job
 *    never adds back a block someone removed on the project's Data trail since).
 *  - From then on every surface asks the project's blocks as for any project: the analysis' model port
 *    (./analysis/model.ts), the sandbox, the web tools, a live session.
 *
 * A server without the governance tables cannot keep a block: the chosen blocks stay unsaved, and the analysis is
 * then off (./analysis/gate.ts) rather than letting a model read a project its importer asked to keep from one.
 */
import type { GovernanceBlockInput } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import { governancePresent, listBlocks, saveBlocks } from '../governance/index.ts';
import type { ImportsDb, ItemRow } from './repo.ts';
import { parsed } from './repo.ts';

const keyOf = (block: GovernanceBlockInput): string => `${block.kind}\u0000${block.value}`;

/** The blocks a request chose for one project, each once, in their order; null when none were chosen. */
export function chosenBlocks(
  blocks: readonly GovernanceBlockInput[] | undefined,
): readonly GovernanceBlockInput[] | null {
  if (blocks === undefined || blocks.length === 0) return null;
  const seen = new Map<string, GovernanceBlockInput>();
  for (const block of blocks) {
    if (!seen.has(keyOf(block))) seen.set(keyOf(block), { kind: block.kind, value: block.value });
  }
  return [...seen.values()];
}

/** Whether the item's chosen blocks are not (yet) the project's: then no AI may read it. */
export const blocksPending = (item: Pick<ItemRow, 'blocks' | 'blocks_saved_at'>): boolean =>
  item.blocks !== null && item.blocks_saved_at === null;

/**
 * Saves the item's chosen blocks as its project's blocks, added to the ones it has, by the importer; then marks them
 * saved. Does nothing when none were chosen or they were saved already, and leaves them pending on a server that
 * keeps no blocks.
 */
export async function saveChosenBlocks(
  db: ImportsDb,
  services: AppServices,
  item: ItemRow,
  importer: string,
): Promise<void> {
  if (!blocksPending(item) || item.project_id === null || item.blocks === null) return;
  // On the item's own handle: a query on the app's would wait for it when it is a transaction (one connection).
  if (!(await governancePresent(db))) return;
  const projectId = item.project_id;
  const have = (await listBlocks(db, 'project', projectId)).map(({ kind, value }) => ({ kind, value }));
  const known = new Set(have.map(keyOf));
  const added = parsed(item.blocks).filter((block) => !known.has(keyOf(block)));
  if (added.length > 0) {
    await saveBlocks(db, 'project', projectId, [...have, ...added], importer, services.now());
  }
  await db
    .updateTable('code_import_items')
    .set({ blocks_saved_at: services.now() })
    .where('id', '=', item.id)
    .execute();
}
