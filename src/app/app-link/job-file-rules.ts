/**
 * P.5, what "Send a file…" lets a person pick. The same refusals as the server's `readProjectFile`
 * (server/features/app-link/job-files.ts), which still decides; this only keeps the picker from offering what it
 * would refuse, and says why. A test pins the size to the server's constant.
 */
import { brand } from '#brand';
import type { CodeTreeEntry } from '../../api/contract/index.ts';
import { projectFolderOf } from '../../lib/kebab.ts';

/** The most one file may weigh (mirrors JOB_FILE_MAX_BYTES on the server). */
export const PICKER_MAX_BYTES = 50 * 1024 * 1024;

/** The project's own data folder (never sent). */
export const DATA_FOLDER = projectFolderOf(brand.app);

/** The copy keys that name a refusal (none takes a parameter). */
export type JobFileRefusalKey =
  | 'appLink.jobs.files.refusedGit'
  | 'appLink.jobs.files.refusedDataFolder'
  | 'appLink.jobs.files.refusedEnv'
  | 'appLink.jobs.files.refusedOutside'
  | 'appLink.jobs.files.refusedTooLarge';

/** Why `entry` can't be picked, as a copy key, or null when it can (a directory is never picked, only opened). */
export function jobFileRefusal(entry: CodeTreeEntry, dataFolder: string = DATA_FOLDER): JobFileRefusalKey | null {
  const parts = entry.path.split('/').filter((part) => part !== '');
  const first = parts[0] ?? '';
  if (first === '.git') return 'appLink.jobs.files.refusedGit';
  if (first === dataFolder) return 'appLink.jobs.files.refusedDataFolder';
  if (entry.kind === 'dir') return null;
  if (/^\.env(\..*)?$/i.test(entry.name)) return 'appLink.jobs.files.refusedEnv';
  if (entry.outsideRoot) return 'appLink.jobs.files.refusedOutside';
  if (entry.size > PICKER_MAX_BYTES) return 'appLink.jobs.files.refusedTooLarge';
  return null;
}
