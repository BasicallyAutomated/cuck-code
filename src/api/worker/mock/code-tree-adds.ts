/**
 * The mock's half of the file tree's additions (server/features/code/tree-adds.ts is the real one): a new folder and
 * an upload placed into a project's in-memory folder, with the server's rules — a plain name inside the project, never
 * `.git` or a protected path, a taken name refused (`ask`) or handled by the choice (`replace`, `keepBoth`, `skip`).
 */
import type { CodeUploadConflictChoice, CodeUploadPlaced } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import type { MemoryToolHost } from '../../../../packages/tool-host/src/memory/index.ts';
import { etagOf } from '../../../../packages/tool-host/src/lib/sha256.ts';
import {
  baseName,
  joinRelative,
  normalizeRelative,
  parentOf,
  ProtectedPaths,
} from '../../../../packages/tool-host/src/policy/paths.ts';
import { ToolFailure } from '../../../../packages/tool-host/src/protocol/errors.ts';
import { codeErrors } from '../../../mocks/code.mock.ts';

/** The repository's own folder, refused at any depth (a protocol constant, not content). */
const GIT_DIRS = ['.git'] as const;

// eslint-disable-next-line no-control-regex -- the rule is about control characters
const CONTROL = /[\u0000-\u001f\u007f]/;

/** `raw` as a path the tree may add, or the server's refusal. */
function entryPath(raw: string, protectedPaths: readonly string[]): string {
  let rel: string;
  try {
    rel = normalizeRelative(raw);
  } catch (error) {
    if (error instanceof ToolFailure) throw new ApiFailure(codeErrors.tool('forbidden', error.error.message).error);
    throw error;
  }
  if (rel === '.' || raw.includes('\\')) throw new ApiFailure(codeErrors.badName.error);
  for (const name of rel.split('/')) {
    if (CONTROL.test(name) || new TextEncoder().encode(name).length > 255) {
      throw new ApiFailure(codeErrors.badName.error);
    }
    if ((GIT_DIRS as readonly string[]).includes(name.toLowerCase()))
      throw new ApiFailure(codeErrors.protectedEntry.error);
  }
  if (new ProtectedPaths(protectedPaths).isProtected(rel)) throw new ApiFailure(codeErrors.protectedEntry.error);
  return rel;
}

export async function mockCreateFolder(
  host: MemoryToolHost,
  protectedPaths: readonly string[],
  raw: string,
): Promise<{ readonly path: string }> {
  const rel = entryPath(raw, protectedPaths);
  if ((await host.fs.lstat(rel)) !== null) throw new ApiFailure(codeErrors.entryExists.error);
  await host.fs.mkdir(rel);
  return { path: rel };
}

export async function mockPlaceUpload(
  host: MemoryToolHost,
  protectedPaths: readonly string[],
  raw: string,
  bytes: Uint8Array,
  choice: CodeUploadConflictChoice,
): Promise<CodeUploadPlaced> {
  const rel = entryPath(raw, protectedPaths);
  const there = await host.fs.lstat(rel);
  let target = rel;
  let outcome: CodeUploadPlaced['outcome'] = 'created';
  if (there !== null) {
    if (choice === 'ask') throw new ApiFailure(codeErrors.entryExists.error);
    if (choice === 'skip') return { path: rel, outcome: 'skipped', size: there.size, etag: null };
    if (choice === 'replace') {
      if (there.kind !== 'file') throw new ApiFailure(codeErrors.entryExists.error);
      outcome = 'replaced';
    } else {
      const name = baseName(rel);
      const dot = name.lastIndexOf('.');
      const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
      for (let n = 2; ; n += 1) {
        const candidate = joinRelative(parentOf(rel), `${stem} (${String(n)})${ext}`);
        if ((await host.fs.lstat(candidate)) === null) {
          target = candidate;
          break;
        }
      }
    }
  }
  await host.fs.writeFile(target, bytes, { createDirs: true });
  return { path: target, outcome, size: bytes.length, etag: etagOf(bytes) };
}
