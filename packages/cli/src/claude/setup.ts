/**
 * `<command> claude setup` (2026-11-20): the PROJECT's own Claude Code settings, so any `claude` run in this folder (a plain one too)
 * starts with this app's memory and reaches its memory tools:
 *
 *  - `.claude/settings.local.json` gains a `SessionStart` hook, `<command> claude hook session-start --project <id>`: it
 *    asks this app for the person's memory block in this project and hands it to Claude Code as context, and names
 *    the run's transcript to this app (./hook.ts); and a `SessionEnd` hook, `… hook session-end --project <id>`, which
 *    names it again once the run ends, so it is read at once. That registration is the person's consent, per project:
 *    a plain `claude` run in a subfolder or a worktree reaches this app this way, never by a scan of a home folder;
 *  - `.mcp.json` gains this app's MCP server, `<command> mcp --project <id>` (stdio, the launch token: recall,
 *    remember, correct, forget, the project documents, and this app's sessions to read), its tools defaulting to the
 *    project (cc/areas-link).
 *
 * The hooks name the PERSON's project id, so they go in Claude Code's local settings file, never the shared
 * `.claude/settings.json` a repository usually commits (review fix 2026-11-21): when git does not ignore
 * `.claude/settings.local.json` already, a line is added to the checkout's `info/exclude` (never to the repository's
 * own `.gitignore`), and the hooks an older setup wrote into `.claude/settings.json` are taken out of it (only
 * commands this app recognises as its own; everything else there is kept).
 *
 * Only the project's folders are written (the git checkout's top by default, `--at <dir>`, or every worktree with
 * `--worktrees`), never the person's home configuration. What is there already is kept: each file gains this app's
 * entry only if it lacks it (written again is a no-op), an old entry naming no project is upgraded to name it, and a
 * file that is not JSON is left alone and named. `<command> claude` runs this before it starts Claude Code.
 *
 * A file git TRACKS is refused (D16): AutoHUB commits its `.claude/settings.local.json`, and an `info/exclude` line does
 * nothing for a tracked file, so the person's project id would land in a commit. Setup then writes nothing there, says
 * why, and offers `--untrack` (`git rm --cached` on that one file, plus the `info/exclude` line; the person commits the
 * removal). A tracked `.mcp.json` is refused the same way when the entry would name a project (`--untrack`, or
 * `--no-mcp` to leave the MCP server out).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { COMMAND } from '../brand.ts';
import { keepOutOfGit, trackedByGit, untrackFile } from './ignore.ts';

/** The hook command a project's `SessionStart` runs. */
export const SESSION_START_HOOK = `${COMMAND} claude hook session-start`;
/** The hook command a project's `SessionEnd` runs (registers the finished run's transcript again: it is read now). */
export const SESSION_END_HOOK = `${COMMAND} claude hook session-end`;

/** The MCP server's name in `.mcp.json` (Claude Code then calls its tools `mcp__<name>__<tool>`). */
export const MCP_SERVER_NAME = COMMAND;

export interface SetupResult {
  /** The files written (relative to the folder), empty when both already had this app's entries. */
  readonly wrote: readonly string[];
  /** Files left alone because they are not JSON objects. */
  readonly skipped: readonly string[];
  /** Files left alone because git tracks them (D16): `--untrack` or `--no-mcp` is the way on. Absent when none. */
  readonly refused?: readonly string[];
  /** Files `--untrack` stopped tracking (the person commits the removal). Absent when none. */
  readonly untracked?: readonly string[];
}

export interface SetupOptions {
  /** `--untrack`: stop tracking a tracked file this app writes for the person, then write it. */
  readonly untrack?: boolean;
  /** `--no-mcp`: leave `.mcp.json` alone. */
  readonly mcp?: boolean;
}

type Json = Record<string, unknown>;

async function readJson(file: string): Promise<Json | null | 'missing'> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return 'missing';
  }
  if (text.trim() === '') return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Json) : null;
  } catch {
    return null;
  }
}

const record = (value: unknown): Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {};

/** A hook's command for a project (named, so the hook needs no linked folder to find it). */
const hookFor = (base: string, projectId: string | null): string =>
  projectId === null ? base : `${base} --project ${projectId}`;

export const sessionStartHookFor = (projectId: string | null): string => hookFor(SESSION_START_HOOK, projectId);
export const sessionEndHookFor = (projectId: string | null): string => hookFor(SESSION_END_HOOK, projectId);

const namesProject = (command: string): boolean => /\s--project\s+\S/.test(command);

/**
 * `settings` with this app's `event` hook (`base`, baked with `projectId`) added, or an old one of this app's that
 * names no project upgraded to name it; null when nothing changes (it is there, naming a project already, or
 * `projectId` is null and any is there).
 */
function withHook(settings: Json, event: string, base: string, projectId: string | null): Json | null {
  const hooks = record(settings['hooks']);
  const entries = Array.isArray(hooks[event]) ? (hooks[event] as unknown[]) : [];
  let present = false;
  let changed = false;
  const next: unknown[] = [];
  for (const entry of entries) {
    const inner = Array.isArray(record(entry)['hooks']) ? (record(entry)['hooks'] as unknown[]) : [];
    const updated: unknown[] = [];
    let touched = false;
    for (const hook of inner) {
      const command = record(hook)['command'];
      if (typeof command === 'string' && command.startsWith(base)) {
        present = true;
        if (projectId !== null && !namesProject(command)) {
          touched = true;
          updated.push({ ...record(hook), command: `${command.trimEnd()} --project ${projectId}` });
          continue;
        }
      }
      updated.push(hook);
    }
    if (touched) changed = true;
    next.push(touched ? { ...record(entry), hooks: updated } : entry);
  }
  if (present && !changed) return null;
  return {
    ...settings,
    hooks: {
      ...hooks,
      [event]: present
        ? next
        : [...entries, { hooks: [{ type: 'command', command: hookFor(base, projectId), timeout: 30 }] }],
    },
  };
}

const OWN_HOOKS = [SESSION_START_HOOK, SESSION_END_HOOK];
const isOwnHook = (hook: unknown): boolean => {
  const command = record(hook)['command'];
  return typeof command === 'string' && OWN_HOOKS.some((base) => command === base || command.startsWith(`${base} `));
};

/**
 * `settings` without the hooks an older setup of this app's wrote (its own commands only: every other hook, entry and
 * setting is kept; an entry, event or `hooks` object left empty by that goes too), or null when it has none.
 */
export function withoutOwnHooks(settings: Json): Json | null {
  const hooks = record(settings['hooks']);
  let changed = false;
  const kept: Json = {};
  for (const [event, value] of Object.entries(hooks)) {
    if (!Array.isArray(value)) {
      kept[event] = value;
      continue;
    }
    const entries: unknown[] = [];
    for (const entry of value) {
      const inner = record(entry)['hooks'];
      if (!Array.isArray(inner) || !inner.some(isOwnHook)) {
        entries.push(entry);
        continue;
      }
      changed = true;
      const rest = inner.filter((hook) => !isOwnHook(hook));
      if (rest.length > 0) entries.push({ ...record(entry), hooks: rest });
    }
    if (entries.length > 0) kept[event] = entries;
  }
  if (!changed) return null;
  const { hooks: _old, ...others } = settings;
  return Object.keys(kept).length > 0 ? { ...others, hooks: kept } : others;
}

/** `settings` with this app's SessionStart hook added (or upgraded to name the project), or null when it has it. */
export function withSessionStartHook(settings: Json, projectId: string | null = null): Json | null {
  return withHook(settings, 'SessionStart', SESSION_START_HOOK, projectId);
}

/** `settings` with this app's SessionEnd hook added (or upgraded to name the project), or null when it has it. */
export function withSessionEndHook(settings: Json, projectId: string | null = null): Json | null {
  return withHook(settings, 'SessionEnd', SESSION_END_HOOK, projectId);
}

/** The MCP server's arguments for a project (`mcp --project <id>`: its tools default to that project). */
export const mcpArgsFor = (projectId: string | null): readonly string[] =>
  projectId === null ? ['mcp'] : ['mcp', '--project', projectId];

/** `config` with this app's MCP server added (or upgraded to name the project), or null when it has it. */
export function withMcpServer(config: Json, projectId: string | null = null): Json | null {
  const servers = record(config['mcpServers']);
  if (MCP_SERVER_NAME in servers) {
    const server = record(servers[MCP_SERVER_NAME]);
    const args = Array.isArray(server['args']) ? (server['args'] as unknown[]) : [];
    if (projectId === null || args.includes('--project')) return null;
    return {
      ...config,
      mcpServers: { ...servers, [MCP_SERVER_NAME]: { ...server, args: [...args, '--project', projectId] } },
    };
  }
  return {
    ...config,
    mcpServers: {
      ...servers,
      [MCP_SERVER_NAME]: { type: 'stdio', command: COMMAND, args: [...mcpArgsFor(projectId)] },
    },
  };
}

const LOCAL_SETTINGS = path.join('.claude', 'settings.local.json');
const SHARED_SETTINGS = path.join('.claude', 'settings.json');

async function writeJson(file: string, value: Json): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** Writes the project's Claude Code settings in `folder` (see the header). */
export async function setupClaudeProject(
  folder: string,
  projectId: string | null = null,
  options: SetupOptions = {},
): Promise<SetupResult> {
  const wrote: string[] = [];
  const skipped: string[] = [];
  const refused: string[] = [];
  const untracked: string[] = [];
  /** Whether a file this app writes for the person may be written: untracked, or untracked now on `--untrack`. */
  const writable = async (file: string): Promise<boolean> => {
    if (!(await trackedByGit(folder, file))) return true;
    if (options.untrack === true && (await untrackFile(folder, file))) {
      untracked.push(file);
      return true;
    }
    refused.push(file);
    return false;
  };
  // 1. The hooks, in the person's own local settings (never into a file git tracks).
  const localFile = path.join(folder, LOCAL_SETTINGS);
  const local = (await writable(LOCAL_SETTINGS)) ? await readJson(localFile) : 'refused';
  if (local === 'refused') {
    // Nothing is written, and the shared settings keep whatever an older setup put there until the hooks can move.
  } else if (local === null) skipped.push(LOCAL_SETTINGS);
  else {
    const start = withSessionStartHook(local === 'missing' ? {} : local, projectId);
    const base = start ?? (local === 'missing' ? {} : local);
    const end = withSessionEndHook(base, projectId);
    const next = end ?? start;
    if (next !== null) {
      await writeJson(localFile, next);
      wrote.push(LOCAL_SETTINGS);
    }
  }
  if (local !== null && local !== 'refused') await keepOutOfGit(folder, LOCAL_SETTINGS);
  // 2. An older setup's hooks out of the shared settings, once the local ones are in place (a file that is not JSON
  // is not this app's to touch).
  const sharedFile = path.join(folder, SHARED_SETTINGS);
  const shared = local === null || local === 'refused' ? null : await readJson(sharedFile);
  if (shared !== null && shared !== 'missing') {
    const next = withoutOwnHooks(shared);
    if (next !== null) {
      await writeJson(sharedFile, next);
      wrote.push(SHARED_SETTINGS);
    }
  }
  // 3. The MCP server (a tracked `.mcp.json` only when the entry names no project; never with `--no-mcp`).
  const mcpFile = path.join(folder, '.mcp.json');
  const mcpAllowed = options.mcp !== false && (projectId === null || (await writable('.mcp.json')));
  const mcp = mcpAllowed ? await readJson(mcpFile) : 'refused';
  if (mcp === 'refused') {
    // Left as it is (refused, or --no-mcp).
  } else if (mcp === null) skipped.push('.mcp.json');
  else {
    const next = withMcpServer(mcp === 'missing' ? {} : mcp, projectId);
    if (next !== null) {
      await writeFile(mcpFile, `${JSON.stringify(next, null, 2)}\n`);
      wrote.push('.mcp.json');
    }
  }
  return {
    wrote,
    skipped,
    ...(refused.length === 0 ? {} : { refused }),
    ...(untracked.length === 0 ? {} : { untracked }),
  };
}
