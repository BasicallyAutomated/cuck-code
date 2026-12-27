/**
 * Codex as an import source (the chat harnesses' `HarnessImportProvider`; 2026-11-29): the projects Codex has worked in on THIS machine,
 * found in its own CODEX_HOME (`CODEX_DATA_DIR`, else `$CODEX_HOME`, else `~/.codex`; never one of this app's Codex
 * account folders), read only:
 *
 *  - a PROJECT is a folder Codex's chats ran in: each rollout's first line names its working folder (`session_meta`),
 *    and the folder holding `.git` above it (or the folder itself) is the project. Its key is that folder's path, and
 *    `folderOf` answers only a folder the rollouts name, never a path a request makes up;
 *  - its CHATS are those rollouts, read by ../../sessions/codex-rollout-parse.ts (the newest CODEX_IMPORT_CHATS);
 *  - its INSTRUCTIONS are the AGENTS.md files in the project, its AGENTS.override.md files and the files Codex's
 *    `project_doc_fallback_filenames` names; the person's own `$CODEX_HOME/AGENTS.md` comes along as user
 *    instructions (applied only when they ask for it);
 *  - its CONFIG is `$CODEX_HOME/config.toml`, credentials removed; its MEMORIES the notes in `$CODEX_HOME/memories`.
 *
 * Never read: `auth.json` or anything else that signs Codex in, its databases, its logs.
 */
import { createReadStream } from 'node:fs';
import { lstat, open, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { brand } from '../../../../brand/brand.config.ts';
import type { AppServices } from '../../../core/module.ts';
import { ImportRefusal } from '../../imports/refusal.ts';
import { readRollout, rolloutHead } from '../../sessions/codex-rollout-parse.ts';
import { buildCodexBundle, CODEX_IMPORT_CHATS, type CodexChat } from './bundle.ts';
import type {
  ChatHarnessAvailability,
  HarnessImportChat,
  HarnessImportProject,
} from '../../../../src/api/contract/index.ts';
import type { HarnessImportBundle, HarnessImportProvider } from '../registry.ts';

/** The most rollouts one look reads the first line of (the newest), and the most bytes one chat is read for. */
const MAX_ROLLOUTS = 5_000;
const MAX_ROLLOUT_BYTES = 64 * 1024 * 1024;
const MAX_TEXT_BYTES = 1024 * 1024;
/** How deep, and how many entries, the AGENTS.md walk goes. */
const WALK_DEPTH = 6;
const WALK_ENTRIES = 20_000;
const SKIP_DIRS = new Set(['.git', 'node_modules', '.venv', 'venv', 'target', 'dist', 'build', '.next', '__pycache__']);

/** Tests only: the Codex folder this machine's person uses (null: the real one). */
let codexHomeOverride: string | null = null;
export function setPlainCodexHome(folder: string | null): void {
  codexHomeOverride = folder;
}

/** Where Codex keeps its state on this machine, as Codex finds it. */
export function plainCodexHome(services: Pick<AppServices, 'config'>, env = process.env): string {
  if (codexHomeOverride !== null) return codexHomeOverride;
  const configured = services.config.CODEX_DATA_DIR;
  if (configured !== undefined) return configured;
  const given = env['CODEX_HOME'];
  if (given !== undefined && given !== '' && path.isAbsolute(given)) return given;
  return path.join(env['HOME'] ?? homedir(), '.codex');
}

interface Rollout {
  readonly path: string;
  readonly mtimeMs: number;
  readonly size: number;
}

/** Every rollout under `<home>/sessions` (and `archived_sessions`), newest first. */
async function rolloutsOf(home: string): Promise<Rollout[]> {
  const found: Rollout[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > 4) return;
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full, depth + 1);
      else if (entry.isFile() && /^rollout-.*\.jsonl$/.test(entry.name)) {
        const info = await stat(full).catch(() => null);
        if (info !== null) found.push({ path: full, mtimeMs: info.mtimeMs, size: info.size });
      }
    }
  };
  await walk(path.join(home, 'sessions'), 0);
  await walk(path.join(home, 'archived_sessions'), 0);
  return found.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, MAX_ROLLOUTS);
}

/** The chats a project lists for picking, and how much of each rollout is read for its title. */
const LIST_CHATS = 100;
const TITLE_BYTES = 128 * 1024;

/** A rollout as a pickable chat: its thread, the person's first words (read from the file's start), its last write. */
async function chatHeadOf(rollout: Rollout): Promise<HarnessImportChat | null> {
  const handle = await open(rollout.path, 'r').catch(() => null);
  if (handle === null) return null;
  try {
    const buffer = Buffer.alloc(Math.min(rollout.size, TITLE_BYTES));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const read = readRollout(buffer.subarray(0, bytesRead), 0, 'quiet', rollout.mtimeMs);
    if (read.threadId === null) return null;
    const first = read.turns[0]?.input.replace(/\s+/g, ' ').trim() ?? '';
    return {
      id: read.threadId,
      title: first.length > 120 ? `${first.slice(0, 120)}…` : first,
      updatedAt: new Date(rollout.mtimeMs).toISOString(),
    };
  } finally {
    await handle.close();
  }
}

/** A rollout's first line (`session_meta`), read without reading the rest. */
async function firstLineOf(file: string): Promise<string | null> {
  const stream = createReadStream(file, { encoding: 'utf8', end: 512 * 1024 });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of lines) return line;
    return null;
  } catch {
    return null;
  } finally {
    lines.close();
    stream.destroy();
  }
}

/** The project a working folder belongs to: the nearest folder above it holding `.git`, else itself. */
async function projectOf(cwd: string): Promise<string> {
  let at = cwd;
  for (;;) {
    if ((await lstat(path.join(at, '.git')).catch(() => null)) !== null) return at;
    const up = path.dirname(at);
    if (up === at) return cwd;
    at = up;
  }
}

const inside = (folder: string, child: string): boolean => child === folder || child.startsWith(folder + path.sep);

interface Found {
  readonly folder: string;
  readonly rollouts: Rollout[];
}

/** The projects Codex's rollouts name, each with its rollouts (newest first). */
async function projectsOf(home: string): Promise<Map<string, Found>> {
  const byFolder = new Map<string, Found>();
  for (const rollout of await rolloutsOf(home)) {
    const line = await firstLineOf(rollout.path);
    const head = line === null ? null : rolloutHead(line);
    if (head?.cwd == null || !path.isAbsolute(head.cwd)) continue;
    const folder = await projectOf(head.cwd);
    const known = byFolder.get(folder) ?? { folder, rollouts: [] };
    known.rollouts.push(rollout);
    byFolder.set(folder, known);
  }
  return byFolder;
}

async function readText(file: string): Promise<string | null> {
  const info = await lstat(file).catch(() => null);
  if (info === null || !info.isFile() || info.size > MAX_TEXT_BYTES) return null;
  return readFile(file, 'utf8').catch(() => null);
}

/** `project_doc_fallback_filenames` of Codex's config (plain names only), or none. */
export function fallbackNamesOf(config: string | null): string[] {
  const line = /^\s*project_doc_fallback_filenames\s*=\s*\[([^\]]*)\]/m.exec(config ?? '')?.[1];
  if (line === undefined) return [];
  return [...line.matchAll(/"([^"\\/]+)"|'([^'\\/]+)'/g)]
    .map((match) => match[1] ?? match[2] ?? '')
    .filter((name) => name !== '' && !name.includes('..'));
}

/** The instruction files in `folder` (repo-relative, forward slashes): AGENTS.md, its overrides and fallbacks. */
async function instructionFilesOf(
  folder: string,
  fallbacks: readonly string[],
): Promise<{ readonly agents: string[]; readonly rules: string[] }> {
  const agents: string[] = [];
  const rules: string[] = [];
  let seen = 0;
  const walk = async (dir: string, rel: string, depth: number): Promise<void> => {
    if (depth > WALK_DEPTH) return;
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      seen += 1;
      if (seen > WALK_ENTRIES) return;
      const relative = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) await walk(path.join(dir, entry.name), relative, depth + 1);
      } else if (entry.isFile()) {
        if (entry.name === 'AGENTS.md') agents.push(relative);
        else if (entry.name === 'AGENTS.override.md' || fallbacks.includes(entry.name)) rules.push(relative);
      }
    }
  };
  await walk(folder, '', 0);
  return { agents: agents.sort(), rules: rules.sort() };
}

const NOT_HERE = 'Codex has kept no chats on this machine (no sessions in its folder).';

export const CODEX_IMPORT: HarnessImportProvider = {
  id: 'codex',
  name: 'Codex',

  async discover(services) {
    const home = plainCodexHome(services);
    const sessions = await stat(path.join(home, 'sessions')).catch(() => null);
    if (sessions?.isDirectory() !== true) {
      const availability: ChatHarnessAvailability = { state: 'unavailable', reason: 'no-account', detail: NOT_HERE };
      return { storage: null, availability, projects: [] };
    }
    const config = await readText(path.join(home, 'config.toml'));
    const projects: HarnessImportProject[] = [];
    for (const found of (await projectsOf(home)).values()) {
      const real = await realpath(found.folder).catch(() => null);
      const folderOk = real !== null && (await stat(real).catch(() => null))?.isDirectory() === true;
      const files = folderOk
        ? await instructionFilesOf(found.folder, fallbackNamesOf(config))
        : { agents: [], rules: [] };
      projects.push({
        key: found.folder,
        name: path.basename(found.folder),
        path: found.folder,
        chats: found.rollouts.length,
        chatList: (await Promise.all(found.rollouts.slice(0, LIST_CHATS).map(chatHeadOf))).flatMap((head) =>
          head === null ? [] : [head],
        ),
        instructionFiles: [...files.agents, ...files.rules],
        configFiles: config === null ? [] : ['config.toml'],
        updatedAt: new Date(found.rollouts[0]?.mtimeMs ?? 0).toISOString(),
        importable: folderOk,
        reason: folderOk ? null : 'Its folder is not on this machine any more.',
      });
    }
    projects.sort((a, b) => ((a.updatedAt ?? '') < (b.updatedAt ?? '') ? 1 : -1));
    return { storage: home, availability: { state: 'available' }, projects };
  },

  async folderOf(services, project) {
    // Only a folder Codex's own rollouts name: never a path a request made up.
    const known = (await projectsOf(plainCodexHome(services))).get(project);
    if (known === undefined)
      throw new ImportRefusal('source_refused', 'Codex has no project at that folder on this machine.');
    return known.folder;
  },

  async bundleOf(services, project, folder, only): Promise<HarnessImportBundle> {
    const home = plainCodexHome(services);
    const known = (await projectsOf(home)).get(project);
    if (known === undefined)
      throw new ImportRefusal('source_refused', 'Codex has no project at that folder on this machine.');
    const chats: CodexChat[] = [];
    // Picked chats: a rollout's first line names its thread; only a picked one is read (the newest CODEX_IMPORT_CHATS).
    const wanted = only === undefined ? null : new Set(only);
    for (const rollout of known.rollouts.slice(0, wanted === null ? CODEX_IMPORT_CHATS : MAX_ROLLOUTS)) {
      if (chats.length >= CODEX_IMPORT_CHATS) break;
      if (rollout.size > MAX_ROLLOUT_BYTES) continue;
      if (wanted !== null) {
        const line = await firstLineOf(rollout.path);
        const head = line === null ? null : rolloutHead(line);
        if (head === null || !wanted.has(head.threadId)) continue;
      }
      const bytes = await readFile(rollout.path).catch(() => null);
      if (bytes === null) continue;
      const read = readRollout(bytes, 0, 'quiet', rollout.mtimeMs);
      if (read.threadId === null || read.turns.length === 0 || read.cwd === null || !inside(known.folder, read.cwd))
        continue;
      chats.push({
        threadId: read.threadId,
        startedAt: read.turns[0]?.startedAt ?? null,
        lastAt: read.turns.at(-1)?.endedAt ?? null,
        turns: read.turns,
      });
    }
    const config = await readText(path.join(home, 'config.toml'));
    // The files are read where the import put them (`folder`): the same paths as in Codex's folder.
    const files = await instructionFilesOf(folder, fallbackNamesOf(config));
    const read = async (relative: readonly string[]) =>
      (
        await Promise.all(
          relative.map(async (rel) => ({ path: rel, text: await readText(path.join(folder, ...rel.split('/'))) })),
        )
      ).flatMap((file) => (file.text === null ? [] : [{ path: file.path, text: file.text }]));
    const memoriesDir = path.join(home, 'memories');
    const memories = (await readdir(memoriesDir, { withFileTypes: true }).catch(() => []))
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .slice(0, 200);
    return buildCodexBundle({
      exporter: `${brand.app.name} Codex import`,
      exportedAt: services.now().toISOString(),
      folder: known.folder,
      storage: home,
      chats,
      instructions: await read(files.agents),
      ruleFiles: await read(files.rules),
      userInstructions: await readText(path.join(home, 'AGENTS.md')),
      config,
      memories: (
        await Promise.all(
          memories.map(async (entry) => ({
            name: entry.name,
            text: await readText(path.join(memoriesDir, entry.name)),
          })),
        )
      ).flatMap((memory) => (memory.text === null ? [] : [{ name: memory.name, text: memory.text }])),
    });
  },
};
