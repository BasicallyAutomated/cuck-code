/**
 * The import form's drafts (./ImportForm.tsx): one per project, what is missing from one before it can be sent, and
 * how the drafts become the request — the files uploaded first through the chunked uploads (`ApiClient.upload`).
 */
import type {
  CodeImportProjectRequest,
  CodeImportSource,
  CodeProjectScope,
  HarnessImportSourceId,
} from '../../../../api/contract/index.ts';
import { ApiFailure, UNREADABLE_FILE } from '../../../../api/errors.ts';
import type { ApiErrorBody } from '../../../../api/contract/index.ts';
import type { CopyText, useCopy } from '../../../../copy/index.ts';

type Translate = ReturnType<typeof useCopy>;
import type { ApiClient } from '../../../../api/index.ts';
import type { PickedFolder } from './pick-folder.ts';

/** The kinds a person can choose on the form (a hub source is made by the link, never here). */
type Kind = Exclude<CodeImportSource['kind'], 'hub'>;
type Scope = Extract<CodeProjectScope, 'org' | 'personal'>;

export interface ImportDraft {
  readonly key: number;
  readonly name: string;
  readonly scope: Scope;
  readonly kind: Kind;
  readonly zip: File | null;
  readonly folder: PickedFolder | null;
  readonly url: string;
  readonly path: string;
  /** A folder on a paired machine (A2d.1's worker path): the machine, and the folder on it (`path`). */
  readonly machineId: string;
  /** Another coding app's project on this machine (`harness` kind): which app, and its own key for the project. */
  readonly harness: HarnessImportSourceId;
  readonly harnessProject: string;
}

/** At most this many projects in one import (the server's own cap). */
export const MAX_DRAFTS = 20;

export const emptyDraft = (key: number): ImportDraft => ({
  key,
  name: '',
  scope: 'org',
  kind: 'zip',
  zip: null,
  folder: null,
  url: '',
  path: '',
  machineId: '',
  harness: 'opencode',
  harnessProject: '',
});

/** What can be missing from a draft before it is sent. */
export type DraftProblem =
  | 'code.imports.form.nameRequired'
  | 'code.imports.form.fileRequired'
  | 'code.imports.form.urlRequired'
  | 'code.imports.form.pathRequired'
  | 'code.imports.form.machineRequired'
  | 'code.imports.form.harnessProjectRequired';

/** What is missing from a draft before it can be sent (a copy key), or null. */
export function draftProblem(draft: ImportDraft): DraftProblem | null {
  if (draft.name.trim() === '') return 'code.imports.form.nameRequired';
  switch (draft.kind) {
    case 'zip':
      return draft.zip === null ? 'code.imports.form.fileRequired' : null;
    case 'folder':
      return draft.folder === null || draft.folder.files.length === 0 ? 'code.imports.form.fileRequired' : null;
    case 'git':
      return /^https:\/\/\S+$/.test(draft.url.trim()) ? null : 'code.imports.form.urlRequired';
    case 'serverPath':
      return draft.path.trim().startsWith('/') ? null : 'code.imports.form.pathRequired';
    case 'workerPath':
      if (draft.machineId === '') return 'code.imports.form.machineRequired';
      return /^(\/|[A-Za-z]:[\\/])/.test(draft.path.trim()) ? null : 'code.imports.form.pathRequired';
    case 'harness':
      return draft.harnessProject === '' ? 'code.imports.form.harnessProjectRequired' : null;
  }
}

/** How many files the drafts upload. */
export const uploadCount = (drafts: readonly ImportDraft[]): number =>
  drafts.reduce((sum, draft) => {
    if (draft.kind === 'zip') return sum + (draft.zip === null ? 0 : 1);
    if (draft.kind === 'folder') return sum + (draft.folder?.files.length ?? 0);
    return sum;
  }, 0);

/**
 * What an import's failure says (2026-12-11): a file the browser
 * could not read, or a connection that dropped even after the chunks were sent again, in words; the server's own
 * refusals as it wrote them.
 */
export function importFailureText(failure: ApiErrorBody, t: Translate): CopyText {
  if (failure.message === UNREADABLE_FILE) return t('code.imports.form.unreadable');
  if (failure.code === 'network') return t('code.imports.form.network');
  return failure.message as CopyText;
}

/** Uploads a file through the chunked uploads and answers its id (a failure throws the upload's error). */
async function uploaded(api: ApiClient, file: File, name: string): Promise<string> {
  const outcome = await api.upload(file, { name }).done;
  if (outcome.kind === 'completed') return outcome.attachment.id;
  if (outcome.kind === 'error') throw new ApiFailure(outcome.error);
  throw new Error('The upload was cancelled.');
}

/** Turns the drafts into the request: uploads first (each counted through `onUploaded`). */
export async function toRequest(
  api: ApiClient,
  drafts: readonly ImportDraft[],
  onUploaded: () => void,
): Promise<readonly CodeImportProjectRequest[]> {
  const projects: CodeImportProjectRequest[] = [];
  for (const draft of drafts) {
    let source: CodeImportSource;
    switch (draft.kind) {
      case 'zip': {
        const zip = draft.zip;
        if (zip === null) throw new Error('No zip was chosen.');
        source = { kind: 'zip', uploadId: await uploaded(api, zip, zip.name) };
        onUploaded();
        break;
      }
      case 'folder': {
        const files = [];
        for (const entry of draft.folder?.files ?? []) {
          files.push({ path: entry.path, uploadId: await uploaded(api, entry.file, entry.file.name) });
          onUploaded();
        }
        source = { kind: 'folder', files };
        break;
      }
      case 'git':
        source = { kind: 'git', url: draft.url.trim() };
        break;
      case 'serverPath':
        source = { kind: 'serverPath', path: draft.path.trim() };
        break;
      case 'workerPath':
        source = { kind: 'workerPath', machineId: draft.machineId, path: draft.path.trim() };
        break;
      case 'harness':
        source = { kind: 'harness', harness: draft.harness, project: draft.harnessProject };
        break;
    }
    projects.push({ name: draft.name.trim(), scope: draft.scope, source });
  }
  return projects;
}
