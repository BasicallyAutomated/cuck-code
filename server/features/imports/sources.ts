/**
 * Each source's checks and fetch (A2d.1): what is refused at the request (so a person hears it at once) and checked
 * again when the job runs (the authoritative check, pinned for git), and how the source's files reach the work folder.
 */
import { createWriteStream } from 'node:fs';
import { mkdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { CodeImportSource } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import type { Resolve } from '../../core/net/safe-fetch.ts';
import { uploadsDb } from '../uploads/repo.ts';
import { IMPORT_GIT_BUNDLE, unpackGitBundle } from './git-bundle.ts';
import { checkGitUrl, type GitCloner } from './git-source.ts';
import { defaultIgnores, type IgnoreMatcher } from './ignore.ts';
import { safeRelative } from './paths.ts';
import { ImportRefusal } from './refusal.ts';
import { machinesOpener } from './worker-open.ts';
import { checkWorkerPath, pullWorkerFolder, type OpenWorkerFolder } from './worker-source.ts';
import { pullHubFiles } from './hub-source.ts';
import { harnessFolderOf } from './harness-source.ts';
import { extractZip, readZipEntries, type ZipLimits } from './zip.ts';

export interface SourceDeps {
  readonly cloner: GitCloner;
  readonly resolve: Resolve;
  readonly selfAddresses: () => ReadonlySet<string>;
  readonly zipLimits: ZipLimits;
  /** How a worker's folder is opened (A2d.1's worker path); default: a Direct lease through the machines service. */
  readonly openWorker?: OpenWorkerFolder;
}

const within = (parent: string, child: string) => child === parent || child.startsWith(parent + path.sep);

/** The real folder a server path names, inside one of IMPORT_SERVER_ROOTS; `source_refused` otherwise. */
export async function resolveServerPath(
  roots: readonly string[],
  requested: string,
  projectsRoot: string | null,
): Promise<string> {
  if (roots.length === 0)
    throw new ImportRefusal('source_refused', 'Importing from a server path is off on this server.');
  if (!path.isAbsolute(requested) || requested.includes('\0')) {
    throw new ImportRefusal('source_refused', 'A server path must be absolute.');
  }
  let real: string;
  try {
    real = await realpath(requested);
  } catch {
    throw new ImportRefusal('source_refused', 'That server path does not exist.');
  }
  for (const root of roots) {
    const realRoot = await realpath(root).catch(() => null);
    if (realRoot !== null && within(realRoot, real)) {
      // The projects' own storage is never a source: it would copy other people's projects.
      if (projectsRoot !== null && (within(projectsRoot, real) || within(real, projectsRoot))) {
        throw new ImportRefusal('source_refused', "That server path holds the server's own projects.");
      }
      if (!(await stat(real)).isDirectory())
        throw new ImportRefusal('source_refused', 'That server path is not a folder.');
      return real;
    }
  }
  throw new ImportRefusal(
    'source_refused',
    'That server path is outside the folders this server allows importing from.',
  );
}

/** The hosts that are this server, by name (its PUBLIC_URL). */
export function selfHosts(services: Pick<AppServices, 'config'>): string[] {
  const hosts = ['localhost'];
  if (services.config.PUBLIC_URL !== undefined) hosts.push(new URL(services.config.PUBLIC_URL).hostname);
  return hosts;
}

/** Whether a path is ignored by `matcher`, itself or through a folder above it (a walk would never reach it). */
export function ignoredOnTheWay(matcher: IgnoreMatcher, relative: string): boolean {
  const parts = relative.split('/');
  for (let index = 1; index < parts.length; index++) {
    if (matcher.ignores(parts.slice(0, index).join('/'), true)) return true;
  }
  return matcher.ignores(relative, false);
}

/** A short label for the job's view (never a secret: a URL with credentials is refused before it gets here). */
export function sourceLabel(source: CodeImportSource, uploadName: string | null): string {
  switch (source.kind) {
    case 'folder':
      return String(source.files.length);
    case 'zip':
      return uploadName ?? 'archive.zip';
    case 'git':
      return source.url;
    case 'serverPath':
    case 'workerPath':
      return source.path;
    case 'hub':
      return 'AutoHUB';
    case 'harness':
      return `${source.harness}: ${source.project}`;
  }
}

/** Checks a folder source's paths (relative, inside the folder, each once). */
export function checkFolderPaths(source: Extract<CodeImportSource, { kind: 'folder' }>): void {
  const seen = new Set<string>();
  for (const file of source.files) {
    const relative = safeRelative(file.path);
    if (relative === null) {
      throw new ImportRefusal(
        'unsafe_archive',
        `The file "${file.path.slice(0, 200)}" would land outside the project folder.`,
      );
    }
    const key = relative.toLowerCase();
    if (seen.has(key)) throw new ImportRefusal('unsafe_archive', `The folder names "${relative}" twice.`);
    seen.add(key);
  }
}

/** Streams one finished upload (system scope: the job checked it belongs to the import) to `target`. */
async function download(services: AppServices, uploadId: string, target: string): Promise<void> {
  const row = await uploadsDb(services.db)
    .selectFrom('attachments')
    .select(['storage_key', 'status'])
    .where('id', '=', uploadId)
    .executeTakeFirst();
  if (row?.status !== 'complete') throw new ImportRefusal('source_unavailable', 'An uploaded file is missing.');
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  await pipeline(await services.storage.get(row.storage_key), createWriteStream(target, { flags: 'wx', mode: 0o600 }));
}

/** Where the source's files are now, and how many the default ignore list dropped on the way in. */
export interface FetchedSource {
  readonly root: string;
  readonly skipped: number;
}

/**
 * Brings the source's files into `work/src` (a fresh folder) and answers the folder to stage from: `work/src`, or the
 * server path itself (read in place, never written). Folder and zip skip what the default ignore list drops.
 */
export async function fetchSource(
  services: AppServices,
  deps: SourceDeps,
  source: CodeImportSource,
  work: string,
  signal: AbortSignal,
  projectsRoot: string,
  /** Who asked (a worker's folder is read through THEIR lease) and the budget the pull stays inside. */
  who: { readonly userId: string; readonly budget: { readonly maxFiles: number; readonly maxBytes: number } },
): Promise<FetchedSource> {
  const src = path.join(work, 'src');
  switch (source.kind) {
    case 'folder': {
      checkFolderPaths(source);
      await mkdir(src, { recursive: true, mode: 0o700 });
      let skipped = 0;
      for (const file of source.files) {
        signal.throwIfAborted();
        const relative = safeRelative(file.path) ?? '';
        if (ignoredOnTheWay(defaultIgnores, relative)) {
          skipped++;
          continue;
        }
        await download(services, file.uploadId, path.join(src, relative));
      }
      return { root: src, skipped };
    }
    case 'zip': {
      const archive = path.join(work, 'archive.zip');
      await download(services, source.uploadId, archive);
      await mkdir(src, { recursive: true, mode: 0o700 });
      // A zip with the history bundle holds the last commit's tracked files: all of them land, and the walk keeps
      // what git tracks (./stage.ts). Any other zip is filtered by the default ignore list on the way.
      const carriesHistory = (await readZipEntries(archive, deps.zipLimits)).some(
        (entry) => entry.name === IMPORT_GIT_BUNDLE,
      );
      const { skipped } = await extractZip(archive, src, deps.zipLimits, (relative) =>
        carriesHistory ? true : !ignoredOnTheWay(defaultIgnores, relative),
      );
      // A transfer's zip may carry the repository's history as a git bundle: it becomes the `.git` (./git-bundle.ts).
      await unpackGitBundle(src, signal);
      return { root: src, skipped };
    }
    case 'git': {
      const target = await checkGitUrl(source.url, {
        resolve: deps.resolve,
        selfHosts: selfHosts(services),
        selfAddresses: deps.selfAddresses(),
      });
      await deps.cloner(target, src, signal);
      return { root: src, skipped: 0 };
    }
    case 'serverPath':
      return {
        root: await resolveServerPath(services.config.IMPORT_SERVER_ROOTS, source.path, projectsRoot),
        skipped: 0,
      };
    case 'workerPath': {
      const folder = await (deps.openWorker ?? machinesOpener(services))(
        who.userId,
        source.machineId,
        checkWorkerPath(source.path),
      );
      try {
        const pulled = await pullWorkerFolder(folder, src, who.budget, signal);
        return { root: src, skipped: pulled.skipped };
      } finally {
        await folder.close();
      }
    }
    case 'hub': {
      // P.14: the linked hub's staged files, fetched DOWN in pieces (./hub-source.ts; the hub is the person's own).
      const pulled = await pullHubFiles(services, source, src, who.budget, signal);
      return { root: src, skipped: pulled.skipped };
    }
    case 'harness':
      // Read in place, as a server path is: the folder the coding app names for the project (./harness-source.ts).
      return { root: await harnessFolderOf(services, source, projectsRoot), skipped: 0 };
  }
}
