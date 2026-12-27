/** What a starter may hold and who may see or publish one. Pure; ./service.ts applies it. */
import {
  INSTRUCTIONS_PATH,
  MAX_STARTER_BYTES,
  MAX_STARTER_FILES,
  type Starter,
  type StarterKind,
  type StarterLevel,
} from './types.ts';

export type StarterProblem =
  'no_title' | 'level_owner' | 'too_many_files' | 'too_big' | 'bad_path' | 'duplicate_path' | 'instructions_path_taken';

/** A relative path inside the project: no `..`, no root, no drive, no backslash, no empty part, no `.git`. */
export function safeRelativePath(path: string): boolean {
  if (path === '' || path.startsWith('/') || path.includes('\\') || /^[a-zA-Z]:/.test(path)) return false;
  if (path.includes('\0')) return false;
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && part !== '.git');
}

/** Everything wrong with a starter, in order; empty: fine. */
export function problemsOf(starter: Starter): readonly StarterProblem[] {
  const out: StarterProblem[] = [];
  if (starter.title.trim() === '') out.push('no_title');
  const ownerOk =
    (starter.level === 'hub' && starter.orgId === null && starter.ownerUserId === null) ||
    (starter.level === 'org' && starter.orgId !== null && starter.ownerUserId === null) ||
    (starter.level === 'personal' && starter.ownerUserId !== null && starter.orgId === null);
  if (!ownerOk) out.push('level_owner');
  if (starter.files.length > MAX_STARTER_FILES) out.push('too_many_files');
  const bytes = starter.files.reduce((sum, file) => sum + Buffer.byteLength(file.content), 0);
  if (bytes + Buffer.byteLength(starter.instructions) > MAX_STARTER_BYTES) out.push('too_big');
  if (starter.files.some((file) => !safeRelativePath(file.path))) out.push('bad_path');
  if (new Set(starter.files.map((file) => file.path)).size !== starter.files.length) out.push('duplicate_path');
  if (starter.instructions !== '' && starter.files.some((file) => file.path === INSTRUCTIONS_PATH)) {
    out.push('instructions_path_taken');
  }
  return out;
}

export interface Viewer {
  readonly userId: string;
  readonly orgId: string | null;
}

/** Hub starters are everyone's; an organisation's are its members'; a personal one is its owner's alone. */
export function visibleTo(starter: Starter, viewer: Viewer): boolean {
  if (starter.level === 'hub') return true;
  if (starter.level === 'org') return starter.orgId !== null && starter.orgId === viewer.orgId;
  return starter.ownerUserId === viewer.userId;
}

export const LEVEL_ORDER: Readonly<Record<StarterLevel, number>> = { personal: 0, org: 1, hub: 2 };

export interface GalleryFilter {
  readonly level?: StarterLevel | undefined;
  readonly kind?: StarterKind | undefined;
  readonly search?: string | undefined;
}

/** The gallery a viewer sees: visible starters, filtered, the nearest level first (personal, org, hub), then by title. */
export function galleryOf<S extends Starter>(
  starters: readonly S[],
  viewer: Viewer,
  filter: GalleryFilter = {},
): readonly S[] {
  const needle = filter.search?.trim().toLowerCase() ?? '';
  return starters
    .filter((starter) => visibleTo(starter, viewer))
    .filter((starter) => filter.level === undefined || starter.level === filter.level)
    .filter((starter) => filter.kind === undefined || starter.kind === filter.kind)
    .filter(
      (starter) =>
        needle === '' ||
        `${starter.title} ${starter.description} ${starter.tags.join(' ')}`.toLowerCase().includes(needle),
    )
    .toSorted((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || a.title.localeCompare(b.title));
}
