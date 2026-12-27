/** What every part of a transfer's apply shares: the context it runs in and the small file helpers (./apply.ts). */
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ClaudeTransferAreaView } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import type { OpenProject } from '../code/workspace.ts';
import type { ProjectTree } from '../imports/areas.ts';
import { writeInside } from '../imports/report/files.ts';
import type { CheckedBundle } from './bundle.ts';

export type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export async function readIfFile(root: string, relative: string): Promise<string | null> {
  const target = path.join(root, ...relative.split('/'));
  const stat = await lstat(target).catch(() => null);
  return stat?.isFile() === true ? readFile(target, 'utf8') : null;
}

/** Writes `text` at `relative` unless it already holds exactly that; answers whether it wrote. */
export async function writeIfChanged(root: string, relative: string, text: string): Promise<boolean> {
  if ((await readIfFile(root, relative)) === text) return false;
  await writeInside(root, relative, text);
  return true;
}

export interface Context {
  readonly services: AppServices;
  readonly principal: Principal;
  readonly orgId: string;
  readonly project: OpenProject;
  readonly bundle: CheckedBundle;
  readonly slug: string;
  readonly transferId: string;
  /** The project's files as the import sees them, read once (instructions, areas and other tools' notes use it). */
  readonly tree: () => Promise<ProjectTree>;
  /** The project's areas after this transfer's suggestions (filled by the areas step, before memory). */
  areas: readonly ClaudeTransferAreaView[];
}

export const dataFolder = (c: Context) => c.services.config.PROJECT_FOLDER;
export const appFolder = (c: Context) => c.services.config.APP_FOLDER;
