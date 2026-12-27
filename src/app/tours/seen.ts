/**
 * Which tours each user has finished or skipped, on this device (`app.v1.tours`, versioned JSON): user key →
 * tour ids. The user key is the signed-in user's id, or `local` when the app has no accounts. A team that wants
 * it across devices stores it with the user's settings instead (docs/recipes/add-a-tour.md).
 */
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { readVersioned, writeVersioned } from '../../lib/storage.ts';

type Seen = Readonly<Record<string, readonly string[]>>;

const VERSION = 1;

const isSeen = (value: unknown): value is Seen =>
  typeof value === 'object' &&
  value !== null &&
  Object.values(value as Record<string, unknown>).every(
    (ids) => Array.isArray(ids) && ids.every((id) => typeof id === 'string'),
  );

const read = (): Seen => readVersioned(STORAGE_KEYS.tours, { version: VERSION, fallback: {}, validate: isSeen });

export function seenTours(user: string): ReadonlySet<string> {
  return new Set(read()[user] ?? []);
}

export function markTourSeen(user: string, tour: string): void {
  const all = read();
  const ids = all[user] ?? [];
  if (ids.includes(tour)) return;
  writeVersioned(STORAGE_KEYS.tours, VERSION, { ...all, [user]: [...ids, tour] });
}

/** Every user's tours show again (the Lab's Platform view; tests). */
export function resetTours(): void {
  writeVersioned(STORAGE_KEYS.tours, VERSION, {});
}
