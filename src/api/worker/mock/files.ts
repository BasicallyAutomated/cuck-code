/**
 * Files' mock fragment: an in-memory drive seeded from src/mocks/files.mock.ts (it holds no data itself) —
 * listings by folder, search, owner or flat, sorted and paged; rename, delete (folders with everything inside),
 * new folders, and finished uploads filed into a folder. It lives as long as the backend.
 */
import type {
  ApiError,
  FileDetails,
  FileEntry,
  filesApi,
  FolderRef,
  Id,
  ListFilesQuery,
} from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { FILES_OWNER, fileSortKey, filesErrors, fileUrlOf, createFilesMocks } from '../../../mocks/files.mock.ts';
import { arraySequence, compareKeys } from '../../../mocks/paginate.ts';
import type { MockFeature, MockFragment } from './context.ts';

/** What the request log keeps: ids and the page query, never a name or the search text (user data). */
function logOf(query: ListFilesQuery): unknown {
  const { q, ...rest } = query;
  return { query: { ...rest, ...(q === undefined ? {} : { q: '…' }) } };
}

export const createFilesMock: MockFeature<typeof filesApi> = (mock) => {
  const variants = mock.data.endpoints.listFiles;
  const entries = new Map<Id, FileEntry>(
    (mock.scenario.seedsEmpty('listFiles') ? variants.empty : variants.populated).data.map((entry) => [
      entry.id,
      entry,
    ]),
  );

  const fail = (error: ApiError): never => {
    throw new ApiFailure(error.error);
  };
  const find = (id: Id): FileEntry => entries.get(id) ?? fail(filesErrors.notFound);
  const children = (folderId: Id | null): FileEntry[] =>
    [...entries.values()].filter((entry) => entry.parentId === folderId);
  /** Refreshes a folder's item count (and its time) after its contents changed. */
  const touchFolder = (folderId: Id | null): void => {
    if (folderId === null) return;
    const folder = entries.get(folderId);
    if (folder) entries.set(folder.id, { ...folder, itemCount: children(folder.id).length, updatedAt: mock.iso() });
  };
  const ancestors = (entry: FileEntry): FolderRef[] => {
    const path: FolderRef[] = [];
    for (let parent = entry.parentId; parent !== null;) {
      const folder = entries.get(parent);
      if (!folder) break;
      path.unshift({ id: folder.id, name: folder.name });
      parent = folder.parentId;
    }
    return path;
  };
  /** A name for `folderId`: not blank, not used by another entry there (case-insensitive). */
  const checkName = (raw: string, folderId: Id | null, except?: Id): string => {
    const name = raw.trim();
    if (name === '') fail(filesErrors.blankName);
    const taken = children(folderId).some(
      (entry) => entry.id !== except && entry.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken) fail(filesErrors.nameTaken);
    return name;
  };
  const checkFolder = (folderId: Id | null): void => {
    if (folderId !== null && find(folderId).kind !== 'folder') fail(filesErrors.notAFolder);
  };

  function listing(query: ListFilesQuery): FileEntry[] {
    const all = [...entries.values()];
    const needle = query.q?.trim().toLowerCase() ?? '';
    let shown: FileEntry[];
    if (needle !== '') shown = all.filter((entry) => entry.name.toLowerCase().includes(needle));
    else if (query.ownerId !== undefined)
      shown = all.filter((entry) => entry.kind === 'file' && entry.ownerId === query.ownerId);
    else if (query.flat === true) shown = all.filter((entry) => entry.kind === 'file');
    else {
      checkFolder(query.folderId ?? null);
      shown = children(query.folderId ?? null);
    }
    if (query.flat === true) shown = shown.filter((entry) => entry.kind === 'file');
    const key = fileSortKey(query.sort ?? 'name');
    return shown.sort((a, b) => compareKeys(key(a), key(b)));
  }

  return {
    listFiles: ({ query }, ctx) =>
      mock.query('listFiles', query.folderId, logOf(query), ctx, variants, (mode) =>
        mode === 'empty'
          ? variants.empty
          : mock.page(arraySequence(listing(query), fileSortKey(query.sort ?? 'name')), query),
      ),
    getFile: ({ path }, ctx) => {
      const details = mock.data.endpoints.getFile;
      return mock.query('getFile', undefined, { fileId: path.fileId }, ctx, details, (): FileDetails => {
        const entry = find(path.fileId);
        return { ...entry, ancestors: ancestors(entry) };
      });
    },
    renameFile: ({ path, body }, ctx) =>
      mock.mutation('renameFile', { fileId: path.fileId }, ctx, mock.data.endpoints.renameFile, () => {
        const entry = find(path.fileId);
        const renamed = { ...entry, name: checkName(body.name, entry.parentId, entry.id), updatedAt: mock.iso() };
        entries.set(entry.id, renamed);
        return renamed;
      }),
    deleteFile: ({ path }, ctx) =>
      mock.mutation('deleteFile', { fileId: path.fileId }, ctx, mock.data.endpoints.deleteFile, () => {
        const entry = find(path.fileId);
        const doomed = [entry.id];
        // Breadth first: the loop reaches the children it appends.
        for (const id of doomed) for (const child of children(id)) doomed.push(child.id);
        for (const id of doomed) entries.delete(id);
        touchFolder(entry.parentId);
        return null;
      }),
    createFolder: ({ body }, ctx) =>
      mock.mutation('createFolder', { parentId: body.parentId }, ctx, mock.data.endpoints.createFolder, () => {
        checkFolder(body.parentId);
        const now = mock.iso();
        const folder: FileEntry = {
          id: mock.newId(),
          kind: 'folder',
          name: checkName(body.name, body.parentId),
          parentId: body.parentId,
          mimeType: null,
          sizeBytes: null,
          url: null,
          width: null,
          height: null,
          itemCount: 0,
          ownerId: FILES_OWNER.id,
          ownerName: FILES_OWNER.displayName,
          createdAt: now,
          updatedAt: now,
        };
        entries.set(folder.id, folder);
        touchFolder(body.parentId);
        return folder;
      }),
    createFile: ({ body }, ctx) =>
      mock.mutation('createFile', { attachmentId: body.attachmentId }, ctx, mock.data.endpoints.createFile, () => {
        checkFolder(body.folderId);
        const attachment = mock.attachments.get(body.attachmentId) ?? fail(filesErrors.attachmentNotFound);
        // A second upload of the same name sits beside the first: the server keeps both.
        const id = mock.newId();
        const file: FileEntry = {
          id,
          kind: 'file',
          name: attachment.name,
          parentId: body.folderId,
          mimeType: attachment.mimeType,
          sizeBytes: attachment.sizeBytes,
          url: fileUrlOf(id),
          width: attachment.width ?? null,
          height: attachment.height ?? null,
          itemCount: null,
          ownerId: FILES_OWNER.id,
          ownerName: FILES_OWNER.displayName,
          createdAt: attachment.createdAt,
          updatedAt: mock.iso(),
        };
        entries.set(file.id, file);
        touchFolder(body.folderId);
        return file;
      }),
    // @gen:handlers
  };
};

/** Files's fragment for the mock backend's table (./fragments.ts): loaded on the first files request. */
export const filesMockFragment: MockFragment<typeof filesApi> = { data: createFilesMocks, handlers: createFilesMock };
