/**
 * Where a session's attached files live for its Claude Code turns (./claude-turn.ts writes them), and their removal
 * with the session or chat (../code/projects-delete.ts, ../chat/routes.ts). No other imports, so a deleting feature
 * can reach it without pulling the sessions' runtime in.
 */
import { rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { AppServices } from '../../core/module.ts';

/** A file name safe in one folder: letters, digits, dots, dashes and underscores. */
export const safeName = (name: string): string =>
  name
    .replace(/[^\w.-]+/g, '_')
    .replace(/^\.+/, '_')
    .slice(0, 120) || 'file';

/**
 * Where a session's attached files go for its Claude Code turns: the app's own folder, beside its working trees
 * (WORKTREES_ROOT: a local disk the app owns), never under PROJECTS_ROOT (A1.5: nothing outside a project is written
 * there, and it may be a share) and never inside a project.
 */
export const engineFilesRoot = (services: Pick<AppServices, 'config'>): string =>
  join(dirname(resolve(services.config.WORKTREES_ROOT)), 'engine-files');

/** Removes the attached files kept for these sessions' Claude Code turns (a deleted session or chat). Never fails. */
export async function removeEngineFiles(
  services: Pick<AppServices, 'config' | 'log'>,
  sessionIds: readonly string[],
): Promise<void> {
  const root = engineFilesRoot(services);
  for (const id of sessionIds)
    await rm(join(root, safeName(id)), { recursive: true, force: true }).catch((error: unknown) => {
      services.log.warn({ err: error, sessionId: id }, 'sessions: a session’s Claude Code files were not removed');
    });
}

/**
 * Where a projectless chat's Claude Code runs (2026-11-24): one empty private folder per chat, beside the
 * engine files (the app's own data area, never under PROJECTS_ROOT and never inside a project). No git, never listed
 * as a project. Made on the chat's first Claude Code turn; removed when the chat is closed, deleted or moved into a
 * project.
 */
export const chatFoldersRoot = (services: Pick<AppServices, 'config'>): string =>
  join(dirname(resolve(services.config.WORKTREES_ROOT)), 'chat-folders');

/** The chat's own folder (not made here). */
export const chatFolderOf = (services: Pick<AppServices, 'config'>, sessionId: string): string =>
  join(chatFoldersRoot(services), safeName(sessionId));

/** Removes these chats' own folders. Never fails. */
export async function removeChatFolders(
  services: Pick<AppServices, 'config' | 'log'>,
  sessionIds: readonly string[],
): Promise<void> {
  for (const id of sessionIds)
    await rm(chatFolderOf(services, id), { recursive: true, force: true }).catch((error: unknown) => {
      services.log.warn({ err: error, sessionId: id }, 'sessions: a chat’s own folder was not removed');
    });
}
