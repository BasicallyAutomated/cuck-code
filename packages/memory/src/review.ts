/**
 * The confidence threshold and the review queue (A1b.5). Below the threshold a memory is stored with status `review`:
 * visible only to the person it came from and to admins (scope.ts), never retrieved for anyone else. A person or an
 * admin then publishes it (revision `publish`) or rejects it (it becomes `forgotten`).
 */
import type { EngineDeps } from './engine.ts';
import type { MemoryPage } from './engine-ports.ts';
import type { MemoryCaller } from './ports.ts';
import type { Memory, RevisionActor } from './types.ts';
import { MemoryRefusal } from './write.ts';

export async function reviewQueue(
  deps: EngineDeps,
  caller: MemoryCaller,
  limit = 50,
  after?: string,
): Promise<MemoryPage> {
  if (deps.admin === null) return { memories: [], next: null };
  const filter = await deps.host.visibility.filterFor(caller);
  return deps.admin.list({ status: 'review', limit, ...(after === undefined ? {} : { after }) }, filter);
}

async function reviewed(deps: EngineDeps, caller: MemoryCaller, id: string): Promise<Memory> {
  const memory = await deps.host.storage.get(id, await deps.host.visibility.filterFor(caller));
  if (memory?.status !== 'review') throw new MemoryRefusal('not-found', 'That memory is not waiting for review.');
  return memory;
}

export async function publishReviewed(
  deps: EngineDeps,
  caller: MemoryCaller,
  id: string,
  actor: RevisionActor,
): Promise<Memory> {
  const memory = await reviewed(deps, caller, id);
  if (caller.impersonating) throw new MemoryRefusal('forbidden', 'Nothing is published while impersonating.');
  // The person it came from may publish it to the anchor only if they could have written there.
  if (!(await deps.host.visibility.canWrite(caller, memory.anchor, memory.categoryId))) {
    throw new MemoryRefusal('forbidden', 'You cannot publish a memory at that anchor.');
  }
  const published = await deps.host.storage.update(id, { status: 'published' }, actor);
  await deps.host.jobs.enqueue({ kind: 'embed', memoryId: id }, { dedupeKey: `embed:${id}` });
  return published;
}

export async function rejectReviewed(
  deps: EngineDeps,
  caller: MemoryCaller,
  id: string,
  actor: RevisionActor,
): Promise<Memory> {
  await reviewed(deps, caller, id);
  return deps.host.storage.update(id, { status: 'forgotten' }, actor);
}
