/**
 * The project a transfer lands in. When `--project-id` names none and this folder is linked to none on the server,
 * the folder itself is imported there first, through the import's own intake (src/api/contract/imports.ts, a zip
 * source): the ignore lists, the secret scan that moves each value into the project's store, the one "Imported"
 * commit. That gives the transfer's knowledge index and its nested rules the code to work on, where an empty project
 * would give them nothing. The import's AI analysis runs only with `--analysis` (`CodeImportProjectRequest.analysis`);
 * otherwise nothing calls a model. Only asked after the person's yes, like the bundle.
 *
 * A git folder is imported from its LAST COMMIT (./git-source.ts, what `git archive HEAD` holds, symlinks and
 * submodules left out). With the transfer's git (D14, ./git-history.ts) the zip also carries the repository as a git
 * bundle at IMPORT_GIT_BUNDLE: every local branch and tag (or HEAD's tree as one commit) and the uncommitted work on
 * its own branch, from which the import makes the project's `.git` (server/features/imports/git-bundle.ts), so the
 * canonical repository has the real history and `main` at the real HEAD. Without it, uncommitted changes and untracked
 * files stay behind and the person is told so. Any other folder is zipped as the import walks it. The folder's own
 * `.git` never travels as files. A folder over `FOLDER_IMPORT_MAX_BYTES` (after the ignore lists, for a walked one) is refused here,
 * with the way round it: import it on the server's Import screen and pass `--project-id`.
 */
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { CodeImportJob } from '../../../../src/api/contract/index.ts';
import { writeZip, type ZipWriteEntry } from '../../../../server/core/storage/zip-write.ts';
import { IMPORT_GIT_BUNDLE } from '../../../../server/features/imports/git-bundle.ts';
import { ImportRefusal } from '../../../../server/features/imports/refusal.ts';
import { planTree } from '../../../../server/features/imports/stage.ts';
import { SdkError, type SdkClient } from '../../../sdk/src/index.ts';
import { say } from '../copy.ts';
import { CliError, EXIT } from '../exit.ts';
import { headSource, HeadTooLarge } from './git-source.ts';
import type { SessionStore } from '../sessions.ts';
import { APPLY_POLL_MS, APPLY_WAIT_MS, BUNDLE_MIME } from './send.ts';

/** What a folder may hold to be imported from here (after the ignore lists, without `.git`). */
export const FOLDER_IMPORT_MAX_BYTES = 512 * 1024 ** 2;
export const FOLDER_IMPORT_MAX_FILES = 60_000;

const SETTLED: ReadonlySet<CodeImportJob['status']> = new Set(['done', 'partial', 'failed']);
const inGit = (relative: string): boolean => relative === '.git' || relative.startsWith('.git/');

/** The project this folder is linked to on `server`, when it still exists there; null otherwise. */
export async function linkedProject(client: SdkClient, store: SessionStore, server: string): Promise<string | null> {
  const known = await store.projectId(server);
  if (known === null) return null;
  const found = await client.api.getCodeProject(known).catch((error: unknown) => {
    if (error instanceof SdkError && error.body.code === 'not_found') return null;
    throw error;
  });
  return found?.id ?? null;
}

export interface FolderZip {
  readonly zip: Buffer;
  readonly files: number;
  /** `head`: the last commit; `folder`: the folder as the import walks it (no git, or no commit yet). */
  readonly from: 'head' | 'folder';
  /** A git folder's working tree differs from HEAD: those changes were left behind (no git bundle carried them). */
  readonly uncommitted: boolean;
  /** The zip carries the repository's git bundle (its history and branches). */
  readonly history: boolean;
}

const tooLarge = (): CliError => new CliError(EXIT.failed, say('transfer.folderTooLarge'));

/**
 * The folder as a zip: its last commit when it is a git folder (with `gitBundle`, the transfer's bundle of its history,
 * at IMPORT_GIT_BUNDLE), else what the import's walk keeps.
 */
export async function zipFolder(root: string, gitBundle: Buffer | null = null): Promise<FolderZip> {
  const head = await headSource(root, { maxFiles: FOLDER_IMPORT_MAX_FILES, maxBytes: FOLDER_IMPORT_MAX_BYTES }).catch(
    (error: unknown) => {
      if (error instanceof HeadTooLarge) throw tooLarge();
      throw error;
    },
  );
  if (head !== null) {
    const entries: ZipWriteEntry[] = head.files.filter((file) => !inGit(file.name) && file.name !== IMPORT_GIT_BUNDLE);
    if (gitBundle !== null) entries.push({ name: IMPORT_GIT_BUNDLE, data: gitBundle, method: 0 });
    return {
      zip: writeZip(entries),
      files: entries.length - (gitBundle === null ? 0 : 1),
      from: 'head',
      uncommitted: gitBundle === null && head.uncommitted,
      history: gitBundle !== null,
    };
  }
  const plan = await planTree(root, { maxFiles: FOLDER_IMPORT_MAX_FILES, maxBytes: Number.MAX_SAFE_INTEGER }).catch(
    (error: unknown) => {
      if (error instanceof ImportRefusal) throw tooLarge();
      throw error;
    },
  );
  const files = plan.files.filter((file) => !inGit(file.relative));
  const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
  if (bytes > FOLDER_IMPORT_MAX_BYTES) throw tooLarge();
  const entries: ZipWriteEntry[] = [];
  for (const file of files) {
    const absolute = path.join(root, file.relative);
    const executable = ((await stat(absolute)).mode & 0o100) !== 0;
    entries.push({ name: file.relative, data: await readFile(absolute), mode: executable ? 0o100755 : 0o100644 });
  }
  return { zip: writeZip(entries), files: entries.length, from: 'folder', uncommitted: false, history: false };
}

export interface FolderImport {
  readonly client: SdkClient;
  readonly root: string;
  readonly analysis: boolean;
  /** The transfer's git bundle (./git-history.ts), carried in the zip; null: the import makes its own commit. */
  readonly gitBundle?: Buffer | null;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly waitMs?: number;
  readonly report?: (line: string) => void;
}

/** Imports the folder as a new project and returns its id once the import has landed. */
export async function importFolderProject(options: FolderImport): Promise<string> {
  const { client, root } = options;
  const name = path.basename(root) || 'project';
  const { zip, files, from, uncommitted, history } = await zipFolder(root, options.gitBundle ?? null);
  options.report?.(
    say(
      history ? 'transfer.importingHistory' : from === 'head' ? 'transfer.importingHead' : 'transfer.importingFolder',
      { folder: root, files },
    ),
  );
  if (uncommitted) options.report?.(say('transfer.uncommitted'));
  const outcome = await client.upload(
    new Blob([new Uint8Array(zip)], { type: BUNDLE_MIME }),
    `${name}.zip`,
    BUNDLE_MIME,
  );
  if (outcome.kind !== 'completed') {
    const message = outcome.kind === 'error' ? outcome.error.message : 'cancelled';
    throw new CliError(EXIT.failed, say('transfer.uploadFailed', { message }));
  }
  let job = await client.api.createCodeImport({
    projects: [{ name, source: { kind: 'zip', uploadId: outcome.attachment.id }, analysis: options.analysis }],
  });
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const deadline = Date.now() + (options.waitMs ?? APPLY_WAIT_MS);
  while (!SETTLED.has(job.status) && Date.now() < deadline) {
    await sleep(APPLY_POLL_MS);
    job = await client.api.getCodeImport(job.id);
  }
  const item = job.items[0];
  if (item?.projectId === null || item?.projectId === undefined || item.phase === 'failed' || job.status === 'failed')
    throw new CliError(
      EXIT.failed,
      say('transfer.importFailed', { message: item?.error?.message ?? job.status, status: job.status }),
    );
  if (!SETTLED.has(job.status))
    throw new CliError(EXIT.failed, say('transfer.importFailed', { message: 'timed out', status: job.status }));
  return item.projectId;
}
