/**
 * `/init` (A2.26): reads a project and PROPOSES its knowledge base, one item at a time, for the person to accept,
 * edit or drop (nothing is written here: the host writes what is accepted). The contract:
 *  - an existing instruction file (CLAUDE.md, AGENTS.md, rules) is read and KEPT byte-identical: no item ever
 *    targets one, and the instructions file is only proposed when the project has none;
 *  - a target that already exists and that `/init` did not write is kept, never overwritten;
 *  - sensitive files (`.env`, keys) and anything `blocked` are never read;
 *  - commands are proven by running them in the sandbox (`CommandRunner`), and the brief says which are not;
 *  - `--refresh` proposes only what differs from what `/init` wrote before, and leaves the person's edits alone.
 */
import { isSecretPath } from './secrets.ts';
import type { Invariant } from '../invariants/index.ts';
import { buildRepoIndex } from '../repo-map/build.ts';
import type { RepoIndex, RepoSource } from '../repo-map/types.ts';
import type { Tripwire } from '../types.ts';
import { detectCommands, proveCommands, type CommandRunner, type ProvenCommand } from './commands.ts';
import {
  briefDocument,
  commandsDocument,
  glossaryDocument,
  isInstructionFile,
  knowledgePaths,
  moduleInstructions,
  moduleMapDocument,
  onboardingDocument,
} from './generate.ts';
import { contentHash } from './hash.ts';
import { projectFolders } from '../project-folders.ts';

export type InitDepth = 'quick' | 'standard' | 'deep';

export type InitItemKind =
  | 'instructions'
  | 'brief'
  | 'module_map'
  | 'glossary'
  | 'commands'
  | 'onboarding'
  | 'module_instructions'
  | 'invariant'
  | 'tripwire';

export interface InitItem {
  readonly id: string;
  readonly kind: InitItemKind;
  readonly title: string;
  /** The file it writes, or null for an invariant or tripwire. */
  readonly path: string | null;
  readonly content: string | null;
  /** `conflict`: the person edited the file since `/init` wrote it; shown as a proposal, never applied by itself. */
  readonly action: 'create' | 'update' | 'conflict';
  readonly invariant: Omit<Invariant, 'id' | 'projectId' | 'createdAt'> | null;
  readonly tripwire: { readonly trigger: Tripwire['trigger']; readonly memoryText: string } | null;
}

export interface InitProposal {
  readonly depth: InitDepth;
  readonly items: readonly InitItem[];
  /** Instruction files found and left untouched. */
  readonly keptFiles: readonly string[];
  /** Targets that exist and were not written by `/init`: left alone. */
  readonly keptTargets: readonly string[];
  readonly commands: readonly ProvenCommand[];
  /** Deep mode: the explorer subagents the caller starts, one per module. */
  readonly explorers: readonly { readonly module: string; readonly task: string }[];
  /** What a refresh compares against: each written file's content hash. */
  readonly manifest: Readonly<Record<string, string>>;
  readonly index: RepoIndex;
}

export interface InitInput {
  readonly source: RepoSource;
  readonly runner: CommandRunner | null;
  readonly depth: InitDepth;
  readonly projectName: string;
  /** The project's data folder, from the host's brand (`.acme`): where the knowledge documents are written. */
  readonly dataFolder: string;
  readonly now: number;
  /** The project's content blocks (a path the person put off limits). */
  readonly blocked?: (path: string) => boolean;
  /** `--refresh`: what `/init` wrote before (path → hash). */
  readonly previousManifest?: Readonly<Record<string, string>> | null;
}

/** A source that never lists or reads what the secret scan and the project's blocks rule out. */
export function scanned(source: RepoSource, blocked: (path: string) => boolean): RepoSource {
  const hidden = (path: string): boolean => isSecretPath(path) || blocked(path);
  return {
    async list(signal) {
      return (await source.list(signal)).filter((entry) => !hidden(entry.path));
    },
    read: (path, signal) => (hidden(path) ? Promise.resolve(null) : source.read(path, signal)),
  };
}

const MODULE_INSTRUCTION_MIN_FILES = 5;

export async function planInit(input: InitInput, signal: AbortSignal): Promise<InitProposal> {
  const folders = projectFolders(input.dataFolder);
  const paths = knowledgePaths(folders);
  const source = scanned(input.source, input.blocked ?? (() => false));
  const index = await buildRepoIndex(source, { now: input.now, dataFolder: folders.root }, signal);
  const listed = (await source.list(signal)).map((entry) => entry.path);
  const present = new Set(listed);
  const keptFiles = listed.filter((path) => isInstructionFile(path, folders)).sort();
  const candidates = input.depth === 'quick' ? [] : await detectCommands(source, signal);
  const runner: CommandRunner = input.runner ?? { run: () => Promise.reject(new Error('no sandbox')) };
  const commands = await proveCommands(candidates, runner, signal);
  const previous = input.previousManifest ?? null;
  const items: InitItem[] = [];
  const keptTargets: string[] = [];
  const manifest: Record<string, string> = { ...(previous ?? {}) };

  const file = async (kind: InitItemKind, title: string, path: string, content: string): Promise<void> => {
    const hash = contentHash(content);
    const id = `init:${kind}:${path}`;
    if (previous === null) {
      if (present.has(path)) {
        keptTargets.push(path);
        return;
      }
      items.push({ id, kind, title, path, content, action: 'create', invariant: null, tripwire: null });
      manifest[path] = hash;
      return;
    }
    const written = previous[path];
    if (!present.has(path)) {
      items.push({ id, kind, title, path, content, action: 'create', invariant: null, tripwire: null });
      manifest[path] = hash;
      return;
    }
    if (written === undefined) {
      keptTargets.push(path);
      return;
    }
    if (written === hash) return;
    const current = await source.read(path, signal);
    const edited = current === null || contentHash(current) !== written;
    items.push({
      id,
      kind,
      title,
      path,
      content,
      action: edited ? 'conflict' : 'update',
      invariant: null,
      tripwire: null,
    });
    if (!edited) manifest[path] = hash;
  };

  await file('brief', 'Architecture brief', paths.brief, briefDocument(input.projectName, index, commands, keptFiles));
  if (input.depth !== 'quick') {
    await file('module_map', 'Module map', paths.moduleMap, moduleMapDocument(index));
    await file('glossary', 'Glossary', paths.glossary, glossaryDocument(index));
    await file('commands', 'Build, test and run commands', paths.commands, commandsDocument(commands));
    await file(
      'onboarding',
      'Onboarding page',
      paths.onboarding,
      onboardingDocument(input.projectName, index, commands),
    );
    if (keptFiles.length === 0 && previous === null) {
      const text = `# ${input.projectName}\n\nSee \`${paths.brief}\` and \`${paths.commands}\`.\n`;
      items.push({
        id: 'init:instructions:AGENTS.md',
        kind: 'instructions',
        title: 'Project instructions',
        path: 'AGENTS.md',
        content: text,
        action: 'create',
        invariant: null,
        tripwire: null,
      });
      manifest['AGENTS.md'] = contentHash(text);
    }
    if (previous === null) {
      for (const proposal of proposeGuards(listed)) items.push(proposal);
    }
  }
  const explorers: { module: string; task: string }[] = [];
  if (input.depth === 'deep') {
    for (const module of index.modules) {
      if (module.id === '.') continue;
      explorers.push({
        module: module.id,
        task: `Read ${module.id} and report its purpose, entry points and the rules a change must respect.`,
      });
      const hasOwn = keptFiles.some((path) => path.startsWith(`${module.id}/`));
      if (module.fileCount >= MODULE_INSTRUCTION_MIN_FILES && !hasOwn) {
        await file(
          'module_instructions',
          `Instructions for ${module.id}`,
          `${module.id}/AGENTS.md`,
          moduleInstructions(module.id, index),
        );
      }
    }
  }
  return { depth: input.depth, items, keptFiles, keptTargets, commands, explorers, manifest, index };
}

/**
 * Invariants drawn from the repo: generated files are off limits. A module's own instruction file (a nested
 * CLAUDE.md or AGENTS.md, a `--deep` AGENTS.md) is NOT turned into a tripwire: the runtime's lazy instruction layer
 * (../tools/instructions/lazy.ts) loads the whole file, read live, the first time the work enters its folder.
 */
function proposeGuards(listed: readonly string[]): readonly InitItem[] {
  const out: InitItem[] = [];
  const generated = listed.filter((path) => /\.generated\.[a-z]+$/.test(path));
  if (generated.length > 0) {
    out.push({
      id: 'init:invariant:generated',
      kind: 'invariant',
      title: 'Generated files are not edited by hand',
      path: null,
      content: null,
      action: 'create',
      invariant: {
        title: 'Generated files are not edited by hand',
        why: `${String(generated.length)} files match *.generated.*: change the generator and regenerate`,
        rule: { kind: 'forbid_path', pathGlob: '**/*.generated.*' },
        severity: 'error',
        origin: 'init',
        status: 'proposed',
      },
      tripwire: null,
    });
  }
  return out;
}
