/**
 * Reading another project's files (`read_other_project_file`, `grep_other_project`: ./tools.ts). The project's MAIN
 * folder only (never a lane's worktree or a session's scratch), through a tool host of its own rooted there, opened
 * for the one call and closed after it: the host's own rules hold (paths stay inside the folder, `.git/` and the
 * project's protected paths are never touched, `.gitignore` is honoured by grep), and it only ever runs `fs.read` and
 * `fs.grep`, which every mode allows and which change nothing.
 *
 * Secrets stay out, on top of the host's rules: a file whose PATH holds only secrets (`.env`, keys, certificate
 * stores: the same shapes `pnpm check:secrets` and the git service scan for) is refused and left out of grep's
 * results, and every line that comes back has secret-shaped values (tokens, keys, `NAME=value` with a secret name)
 * replaced by `[redacted]`.
 */
import { stat } from 'node:fs/promises';
import type { FsGrepOutput, FsReadOutput } from '../../../../packages/tool-host/src/protocol/index.ts';
import { createNodeToolHost } from '../../../../packages/tool-host/src/node/index.ts';
import { normalizeRelative, redact, REDACTED } from '../../../../packages/tool-host/src/policy/index.ts';
import { SECRET_RULES, scanPath } from '../../../../packages/tool-host/src/policy/secrets.ts';
import type { AppServices } from '../../../core/module.ts';
import { folderOfPlace } from '../../project-folders/folder.ts';
import type { OtherProject } from './resolve.ts';

/** Globs the reader's host refuses besides the project's own protected paths: the files that only hold secrets. */
export const SECRET_PATH_GLOBS: readonly string[] = [
  '**/.env',
  '**/.env.*',
  '**/*.pem',
  '**/*.key',
  '**/*.p12',
  '**/*.pfx',
  '**/*.p8',
  '**/*.jks',
  '**/*.keystore',
  '**/*.ppk',
  '**/id_rsa',
  '**/id_dsa',
  '**/id_ecdsa',
  '**/id_ed25519',
];

const GLOBAL_RULES = SECRET_RULES.map(
  (rule) =>
    new RegExp(rule.pattern.source, rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`),
);

/** The text with every secret-shaped value replaced (the fixed secret shapes, then the log redactor's). */
export function scrubSecrets(text: string): string {
  let out = text;
  for (const rule of GLOBAL_RULES) out = out.replace(rule, REDACTED);
  return redact(out);
}

/** Whether a root-relative path names a file that only ever holds secrets. */
export const isSecretPath = (rel: string): boolean => scanPath(rel).length > 0;

export type ReadOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: 'refused' | 'gap' | 'failed' | 'invalid'; readonly message: string };

/** The project's folder on this machine, or a gap in words when it has none yet. */
export async function folderOf(services: AppServices, project: OtherProject): Promise<ReadOutcome<string>> {
  const folder = await folderOfPlace(services, services.db, {
    id: project.id,
    scope: project.scope,
    orgId: project.orgId,
    ownerId: project.ownerId,
  });
  const found = await stat(folder).catch(() => null);
  if (found?.isDirectory() !== true)
    return {
      ok: false,
      reason: 'gap',
      message: `${project.name} has no folder on this machine yet, so it has no files to read: that says nothing about what it knows (try search_other_project)`,
    };
  return { ok: true, value: folder };
}

async function withReader<T>(
  services: AppServices,
  project: OtherProject,
  work: (
    call: (tool: 'fs.read' | 'fs.grep', input: unknown) => Promise<ReadOutcome<unknown>>,
  ) => Promise<ReadOutcome<T>>,
): Promise<ReadOutcome<T>> {
  const folder = await folderOf(services, project);
  if (!folder.ok) return folder;
  const host = await createNodeToolHost({
    root: folder.value,
    git: false,
    pty: null,
    lsp: false,
    enforce: false,
    permissions: { mode: 'plan' },
    protectedPaths: [...SECRET_PATH_GLOBS, ...project.protectedPaths],
  });
  try {
    let n = 0;
    return await work(async (tool, input) => {
      n += 1;
      const result = await host.call({ id: `cross-project-${String(n)}`, tool, input });
      if (result.ok) return { ok: true, value: result.output };
      const code = result.error.code;
      return {
        ok: false,
        reason:
          code === 'protected_path' || code === 'outside_root'
            ? 'refused'
            : code === 'not_found' || code === 'invalid_input' || code === 'binary_file'
              ? 'invalid'
              : 'failed',
        message:
          code === 'protected_path'
            ? 'that path is protected in its project (secrets, .git, or the project’s protected paths): never read from another project'
            : `${project.name}: ${result.error.message}`,
      };
    });
  } finally {
    await host.dispose();
  }
}

export interface OtherFileRead {
  readonly project: string;
  readonly path: string;
  /** The lines asked for, each prefixed with its 1-based number and a tab; secret-shaped values redacted. */
  readonly content: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly totalLines: number;
  readonly nextOffset: number | null;
}

export async function readOtherProjectFile(
  services: AppServices,
  project: OtherProject,
  request: { readonly path: string; readonly offset?: number; readonly limit?: number },
): Promise<ReadOutcome<OtherFileRead>> {
  let rel: string;
  try {
    rel = normalizeRelative(request.path);
  } catch {
    return { ok: false, reason: 'invalid', message: 'a path inside the project, relative to its root' };
  }
  if (isSecretPath(rel))
    return { ok: false, reason: 'refused', message: `${rel} holds secrets: never read from another project` };
  return withReader(services, project, async (call) => {
    const read = await call('fs.read', {
      path: rel,
      ...(request.offset === undefined ? {} : { offset: request.offset }),
      ...(request.limit === undefined ? {} : { limit: request.limit }),
    });
    if (!read.ok) return read;
    const out = read.value as FsReadOutput;
    if (out.binary) return { ok: false, reason: 'invalid', message: `${out.path} is binary: this reads text` };
    const lines = out.content === '' ? [] : scrubSecrets(out.content).split('\n');
    return {
      ok: true,
      value: {
        project: project.name,
        path: out.path,
        content: lines.map((line, index) => `${String(out.startLine + index)}\t${line}`).join('\n'),
        startLine: out.startLine,
        endLine: out.endLine,
        totalLines: out.totalLines,
        nextOffset: out.endLine < out.totalLines ? out.endLine + 1 : null,
      },
    };
  });
}

export interface OtherGrep {
  readonly project: string;
  /** `path:line: text` per match (or a path per file), secret-shaped values redacted. */
  readonly lines: readonly string[];
  readonly filesSearched: number;
  readonly truncated: boolean;
  /** Matches left out because their file holds only secrets. */
  readonly withheld: number;
}

export async function grepOtherProject(
  services: AppServices,
  project: OtherProject,
  request: {
    readonly pattern: string;
    readonly path?: string;
    readonly glob?: string;
    readonly literal?: boolean;
    readonly ignoreCase?: boolean;
    readonly outputMode?: 'matches' | 'files';
    readonly limit?: number;
  },
): Promise<ReadOutcome<OtherGrep>> {
  return withReader(services, project, async (call) => {
    const found = await call('fs.grep', {
      pattern: request.pattern,
      ...(request.path === undefined ? {} : { path: request.path }),
      ...(request.glob === undefined ? {} : { glob: request.glob }),
      ...(request.literal === undefined ? {} : { literal: request.literal }),
      ...(request.ignoreCase === undefined ? {} : { ignoreCase: request.ignoreCase }),
      ...(request.outputMode === undefined ? {} : { outputMode: request.outputMode }),
      ...(request.limit === undefined ? {} : { limit: request.limit }),
    });
    if (!found.ok) return found;
    const out = found.value as FsGrepOutput;
    const files = request.outputMode === 'files';
    const kept = files
      ? out.files.filter((path) => !isSecretPath(path))
      : out.matches.filter((m) => !isSecretPath(m.path));
    const withheld = (files ? out.files.length : out.matches.length) - kept.length;
    const lines = files
      ? (kept as readonly string[])
      : (kept as FsGrepOutput['matches']).map((m) => `${m.path}:${String(m.line)}: ${scrubSecrets(m.text)}`);
    return {
      ok: true,
      value: { project: project.name, lines, filesSearched: out.filesSearched, truncated: out.truncated, withheld },
    };
  });
}
