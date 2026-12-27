/**
 * Who hears that a shared copy changed (A4g.10): the people on that file, the one who caused it left out. Pure; the
 * hub (./people-live.ts) publishes it as a realtime hint (`resource.changed code-coedit:<project>`), and each browser
 * then asks the copy what changed since its revision. A person on another file of the project, or only in the
 * organisation, is not told: they have not opened it.
 */
import type { RealtimeAudience } from '../../core/events.ts';

export function peopleAudience(onFile: readonly string[], actor: string | null): RealtimeAudience | null {
  const users = onFile.filter((id) => id !== actor);
  return users.length === 0 ? null : { users };
}

/** The realtime resource a change names: refetch `syncCodeSharedFile` for the project's open file. */
export const coEditResource = (projectId: string): string => `code-coedit:${projectId}`;
