/**
 * Instruction files in the terminal (A2.17): the folder's `AGENTS.md`, `CLAUDE.md`, rules files and `CLAUDE.local.md`,
 * and the person's own file, read in Claude Code's precedence by the agent runtime's `loadInstructions`, and the `#`
 * shortcut that adds one line to the right one (`quickAdd`).
 *
 * The person's own file is `<config dir>/CLAUDE.md`; a Claude Code user's `~/.claude/CLAUDE.md` is read when that one
 * does not exist (never written: `#user` always writes the CLI's own). Project files are read and written through the
 * tool host's confined file system, so `#` can never write outside the folder.
 *
 * Every local session also starts with the working policy (A4g.14, `cliDefaultSections`): the same text, from the
 * same source (@cuckcode/agent-runtime › `workingPolicySection`), as a server session's.
 */
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  fileSystemInstructionSource,
  loadInstructions,
  parseQuickNote,
  quickAdd,
  type InstructionFile,
  type InstructionSource,
} from '@cuckcode/agent-runtime/instructions';
import {
  DEFAULT_TEST_POLICY,
  workingPolicySection,
  type ContextSection,
  type TestPolicy,
} from '@cuckcode/agent-runtime';
import { NodeFs } from '../../tool-host/src/node/index.ts';
import { APP_FOLDER } from './brand.ts';

export { parseQuickNote };

async function readText(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return null;
  }
}

/** `~/…` for a file under `home`, with `/` on every platform (as the project files' paths are), else the path. */
function homeLabel(file: string, home: string): string {
  if (!file.startsWith(home + path.sep)) return file;
  return `~/${file
    .slice(home.length + 1)
    .split(path.sep)
    .join('/')}`;
}

/** The folder's instruction files plus the person's own, for `root`. */
export async function cliInstructionSource(
  root: string,
  configDir: string,
  home: string = os.homedir(),
): Promise<InstructionSource> {
  const own = path.join(configDir, 'CLAUDE.md');
  const claudeCode = path.join(home, '.claude', 'CLAUDE.md');
  return fileSystemInstructionSource(await NodeFs.create(root), {
    async readUser() {
      for (const file of [own, claudeCode]) {
        const content = await readText(file);
        if (content !== null) return { label: homeLabel(file, home), content };
      }
      return null;
    },
    async appendUser(line) {
      await mkdir(configDir, { recursive: true, mode: 0o700 });
      const existing = await readText(own);
      await appendFile(own, `${existing === null || existing.endsWith('\n') ? '' : '\n'}${line}\n`, { mode: 0o600 });
      return own;
    },
  });
}

/** The files that apply here, weakest first (an unreadable folder has none). */
export async function instructionFilesFor(source: InstructionSource): Promise<readonly InstructionFile[]> {
  return loadInstructions(source, { appFolder: APP_FOLDER }).catch(() => []);
}

/** Adds a `#` line; the file it went to and whether that file is new. */
export function addNote(
  source: InstructionSource,
  note: NonNullable<ReturnType<typeof parseQuickNote>>,
): Promise<{ readonly path: string; readonly created: boolean }> {
  return quickAdd(source, note.scope, note.note);
}

/**
 * A local session's default opening sections (A4g.14): the working policy first, then the folder's instruction files
 * when a source is given. Local mode has no project settings, so the policy is speed first unless the caller says.
 */
export function cliDefaultSections(
  source: InstructionSource | null = null,
  policy: TestPolicy = DEFAULT_TEST_POLICY,
): () => Promise<readonly ContextSection[]> {
  return async () => {
    const files = source === null ? [] : await instructionFilesFor(source);
    return [
      workingPolicySection(policy),
      ...files.map((file) => ({ kind: 'instructions' as const, label: file.path, text: file.content.trim() })),
    ];
  };
}
