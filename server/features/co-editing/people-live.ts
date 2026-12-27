/**
 * The hub's half of people on a shared copy (A4g.10): a change to a copy becomes one realtime hint to the people on
 * it. Changes arrive in bursts (a typed word is several edits; a cursor moves on every key), so hints are coalesced:
 * the first change schedules one hint, later ones inside the window ride it. The hint carries no data: the browser
 * asks for what changed since its revision. The audience rule is looked up through `coEditCore`, so a proof can run
 * the same routes over a mutant rule (./people-mutants.ts) and show its check catches it. Nothing but a test sets it.
 */
import type { AppServices } from '../../core/module.ts';
import { coEditResource, peopleAudience } from './people-fanout.ts';
import type { FileChange } from './shared-file.ts';
import type { CoEditService } from './service.ts';
import type { SharedText } from './text.ts';

/** Changes inside this window share one hint. */
export const HINT_WINDOW_MS = 40;

export interface CoEditCore {
  readonly peopleAudience: typeof peopleAudience;
  /** The text a new copy keeps (a mutant's: ./people-mutants.ts); none: the real `SharedText`. */
  readonly textOf?: (initial: string) => SharedText;
}

const cores = new WeakMap<AppServices, Partial<CoEditCore>>();

/** Tests: run the fan-out over this rule instead (a mutant's); null puts the real one back. */
export function setCoEditCore(services: AppServices, core: Partial<CoEditCore> | null): void {
  if (core === null) cores.delete(services);
  else cores.set(services, core);
}

export const coEditCore = (services: AppServices): CoEditCore => ({ peopleAudience, ...cores.get(services) });

/** The `changed` hook of the app's `CoEditService`; `service` is read when a hint goes out (it is built after it). */
export function peopleFanout(services: AppServices, service: () => CoEditService) {
  const scheduled = new Map<string, { actors: Set<string | null> }>();
  return (
    file: { readonly projectId: string; readonly path: string },
    _change: FileChange,
    actor: string | null,
  ): void => {
    const key = `${file.projectId}\u0000${file.path}`;
    const waiting = scheduled.get(key);
    if (waiting !== undefined) {
      waiting.actors.add(actor);
      return;
    }
    const entry = { actors: new Set<string | null>([actor]) };
    scheduled.set(key, entry);
    setTimeout(() => {
      scheduled.delete(key);
      const copy = service().get(file.projectId, file.path);
      if (copy === null) return;
      const onFile = copy.people().map((person) => person.id);
      // One actor: the others hear it. Several (a burst from two people): each of them also hears the other's.
      const only = entry.actors.size === 1 ? ([...entry.actors][0] ?? null) : null;
      const audience = coEditCore(services).peopleAudience(onFile, only);
      if (audience === null) return;
      void services.hooks
        .publishRealtime(
          services.db,
          audience,
          { type: 'resource.changed', resource: coEditResource(file.projectId) },
          { ephemeral: true },
        )
        .catch((error: unknown) => {
          services.log.warn({ err: error }, 'co-editing: a change hint was not published');
        });
    }, HINT_WINDOW_MS).unref();
  };
}
