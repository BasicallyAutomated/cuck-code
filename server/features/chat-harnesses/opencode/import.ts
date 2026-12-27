/**
 * OpenCode as an import source (src/api/contract/chat-harnesses.ts › HarnessImportProvider; 2026-11-29):
 *
 *  - `discover`: the projects OpenCode keeps on this machine (./store.ts: its database, or its older JSON files), each with its folder, its chats' count, its
 *    instruction and config files; one whose folder is gone is listed, not importable.
 *  - `folderOf`: the folder OpenCode recorded for the project (never a path a request gives).
 *  - `bundleOf`: its chats, its AGENTS.md / CLAUDE.md files, the files its `instructions` setting names and its config
 *    (`opencode.json`, `.opencode/agent|command/*.md`), read from the project's imported copy, as a transfer bundle
 *    (./bundle.ts).
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import type { HarnessImportProject } from '../../../../src/api/contract/index.ts';
import { brand } from '../../../../brand/brand.config.ts';
import type { AppServices } from '../../../core/module.ts';
import { ImportRefusal } from '../../imports/refusal.ts';
import type { HarnessImportProvider } from '../registry.ts';
import { buildOpenCodeBundle, OPENCODE_IMPORT_CHATS } from './bundle.ts';
import { openCodeDataDir, openOpenCodeStore, type OpenCodeReader } from './store.ts';

/** Folders an instruction-file walk never enters. */
const SKIP = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'target',
  '.venv',
  'venv',
  '.next',
  'coverage',
  '.cache',
]);
const INSTRUCTION_NAMES = new Set(['AGENTS.md', 'CLAUDE.md']);
const CONFIG_NAMES = ['opencode.json', 'opencode.jsonc'];
const MAX_WALK = 4_000;
const MAX_DEPTH = 5;
const MAX_FILE = 1024 * 1024;

/** How the storage is shown (the home folder as `~`). */
const shown = (dir: string): string => {
  const home = homedir();
  return dir === home || dir.startsWith(home + path.sep) ? `~${dir.slice(home.length)}` : dir;
};

async function isFolder(dir: string): Promise<boolean> {
  return stat(dir).then(
    (info) => info.isDirectory(),
    () => false,
  );
}

/** Repo-relative paths of the AGENTS.md / CLAUDE.md files under `root` (bounded walk). */
export async function instructionFilesIn(root: string): Promise<readonly string[]> {
  const found: string[] = [];
  let seen = 0;
  const walk = async (relative: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || seen > MAX_WALK) return;
    const entries = await readdir(path.join(root, relative), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      seen += 1;
      if (seen > MAX_WALK) return;
      const name = relative === '' ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory() && !SKIP.has(entry.name)) await walk(name, depth + 1);
      else if (entry.isFile() && INSTRUCTION_NAMES.has(entry.name)) found.push(name);
    }
  };
  await walk('', 0);
  return found.sort();
}

/** Repo-relative paths of its config files: opencode.json(c) and `.opencode/{agent,command,…}/*.md`. */
export async function configFilesIn(root: string): Promise<readonly string[]> {
  const found: string[] = [];
  for (const name of CONFIG_NAMES) {
    if (
      await stat(path.join(root, name)).then(
        (info) => info.isFile(),
        () => false,
      )
    )
      found.push(name);
  }
  for (const folder of ['agent', 'agents', 'command', 'commands', 'mode', 'modes']) {
    const entries = await readdir(path.join(root, '.opencode', folder), { withFileTypes: true }).catch(() => []);
    for (const entry of entries)
      if (entry.isFile() && entry.name.endsWith('.md')) found.push(`.opencode/${folder}/${entry.name}`);
  }
  return found.sort();
}

/** OpenCode's config as JSON (its JSONC comments and trailing commas allowed); null when it is not readable. */
export function parseOpenCodeConfig(text: string): Record<string, unknown> | null {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i] ?? '';
    const next = text[i + 1] ?? '';
    if (inString) {
      out += char;
      if (char === '\\') {
        out += next;
        i += 1;
      } else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
    } else if (char === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if (char === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 1;
    } else out += char;
  }
  try {
    const parsed: unknown = JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** The files OpenCode's `instructions` setting names inside the project (plain paths; a glob's own folder's files). */
export async function configInstructionPaths(root: string, config: Record<string, unknown> | null): Promise<string[]> {
  const listed = Array.isArray(config?.['instructions']) ? (config['instructions'] as unknown[]) : [];
  const out = new Set<string>();
  for (const entry of listed) {
    if (typeof entry !== 'string' || entry.trim() === '' || path.isAbsolute(entry) || entry.includes('..')) continue;
    const clean = entry.replace(/^\.\//, '');
    if (!/[*?[\]{}]/.test(clean)) {
      if (
        await stat(path.join(root, clean)).then(
          (info) => info.isFile(),
          () => false,
        )
      )
        out.add(clean);
      continue;
    }
    // A glob: its fixed folder, then the files there whose names match (`docs/*.md`).
    const parts = clean.split('/');
    const at = parts.findIndex((part) => /[*?[\]{}]/.test(part));
    const folder = parts.slice(0, at).join('/');
    const pattern = new RegExp(
      `^${(parts[at] ?? '*')
        .replace(/[.+^${}()|\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\?/g, '.')}$`,
    );
    if (at !== parts.length - 1) continue;
    for (const entry of await readdir(path.join(root, folder), { withFileTypes: true }).catch(() => []))
      if (entry.isFile() && pattern.test(entry.name)) out.add(folder === '' ? entry.name : `${folder}/${entry.name}`);
  }
  return [...out].sort();
}

async function readText(root: string, relative: string): Promise<string | null> {
  const file = path.join(root, ...relative.split('/'));
  const info = await stat(file).catch(() => null);
  if (info === null || !info.isFile() || info.size > MAX_FILE * 4) return null;
  return readFile(file, 'utf8').catch(() => null);
}

function withStore<T>(services: AppServices, read: (store: OpenCodeReader) => T): T | null {
  const store = openOpenCodeStore(openCodeDataDir(services.config));
  if (store === null) return null;
  try {
    return read(store);
  } finally {
    store.close();
  }
}

/** The chats a project lists for picking, and the most folderless chats one import brings. */
const LIST_CHATS = 100;
export const FOLDERLESS_IMPORT_CHATS = 100;

const headOf = (chat: { readonly id: string; readonly title: string; readonly updatedAt: number | null }) => ({
  id: chat.id,
  title: chat.title,
  updatedAt: chat.updatedAt === null ? null : new Date(chat.updatedAt).toISOString(),
});

export const OPENCODE_IMPORT: HarnessImportProvider = {
  id: 'opencode',
  name: 'OpenCode',

  async discover(services) {
    const dir = openCodeDataDir(services.config);
    const listed = withStore(services, (store) => {
      const rows = store.projects();
      const loose = store.folderless();
      const heads = new Map(
        [...rows, ...(loose === null ? [] : [loose])].map((row) => [
          row.id,
          store.chatHeads(row.id, LIST_CHATS).map(headOf),
        ]),
      );
      return { rows, loose, heads };
    });
    const rows = listed === null ? null : listed.rows;
    const heads = (id: string) => listed?.heads.get(id) ?? [];
    if (rows === null)
      return {
        storage: null,
        availability: {
          state: 'unavailable',
          reason: 'not-installed',
          detail: `OpenCode keeps no projects on this machine (no opencode.db nor storage folder in ${shown(dir)}).`,
        },
        projects: [],
      };
    const projects = await Promise.all(
      rows.map(async (row): Promise<HarnessImportProject> => {
        const here = await isFolder(row.worktree);
        return {
          key: row.id,
          chatList: heads(row.id),
          name: row.name ?? path.basename(row.worktree),
          path: row.worktree,
          chats: row.chats,
          instructionFiles: here ? await instructionFilesIn(row.worktree) : [],
          configFiles: here ? await configFilesIn(row.worktree) : [],
          updatedAt: row.updatedAt === null ? null : new Date(row.updatedAt).toISOString(),
          importable: here,
          reason: here ? null : 'Its folder is no longer on this machine.',
        };
      }),
    );
    // OpenCode's folderless "global" chats: no folder to import, only the chats (as projectless ones).
    const loose = listed?.loose ?? null;
    if (loose !== null)
      projects.push({
        key: loose.id,
        name: loose.name ?? 'global',
        path: '',
        chats: loose.chats,
        chatList: heads(loose.id),
        folderless: true,
        instructionFiles: [],
        configFiles: [],
        updatedAt: loose.updatedAt === null ? null : new Date(loose.updatedAt).toISOString(),
        importable: true,
        reason: null,
      });
    return { storage: shown(dir), availability: { state: 'available' }, projects };
  },

  // eslint-disable-next-line @typescript-eslint/require-await -- the provider contract is async
  async folderOf(services, project) {
    const row = withStore(services, (store) => store.project(project));
    if (row === null) throw new ImportRefusal('source_refused', 'OpenCode keeps no such project on this machine.');
    return row.worktree;
  },

  folderlessChatsOf(services, project, chats) {
    const found = withStore(services, (store) =>
      store.folderless()?.id === project
        ? store.chats(project, FOLDERLESS_IMPORT_CHATS, chats === undefined ? undefined : new Set(chats))
        : null,
    );
    return found === null
      ? Promise.reject(new ImportRefusal('source_refused', 'OpenCode keeps no such folderless chats here.'))
      : Promise.resolve(found);
  },

  async bundleOf(services, project, folder, chats) {
    const only = chats === undefined ? undefined : new Set(chats);
    const found = withStore(services, (store) => ({
      row: store.project(project),
      chats: store.chats(project, OPENCODE_IMPORT_CHATS + 1, only),
    }));
    if (found?.row === null || found === null)
      throw new ImportRefusal('source_refused', 'OpenCode keeps no such project on this machine.');
    const read = async (paths: readonly string[]) =>
      (
        await Promise.all(paths.map(async (relative) => ({ path: relative, text: await readText(folder, relative) })))
      ).filter((file): file is { path: string; text: string } => file.text !== null);
    const configPaths = await configFilesIn(folder);
    const configText = configPaths.includes('opencode.json')
      ? await readText(folder, 'opencode.json')
      : configPaths.includes('opencode.jsonc')
        ? await readText(folder, 'opencode.jsonc')
        : null;
    const extras = await configInstructionPaths(folder, configText === null ? null : parseOpenCodeConfig(configText));
    const instructions = await instructionFilesIn(folder);
    return buildOpenCodeBundle({
      exporter: `${brand.app.name} OpenCode import`,
      exportedAt: services.now().toISOString(),
      project: { id: found.row.id, worktree: found.row.worktree },
      storage: `${shown(openCodeDataDir(services.config))} (OpenCode)`,
      chats: found.chats,
      instructions: await read(instructions),
      configInstructions: await read(extras.filter((relative) => !instructions.includes(relative))),
      config: await read(configPaths),
    });
  },
};
