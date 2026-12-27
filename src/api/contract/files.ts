/**
 * Files: the user's folders and files (the Files tab). Uploading goes through the uploads contract
 * (`ApiClient.upload`); `createFile` then files the finished attachment into a folder. Names are data.
 */
import type { CursorPage, Id, IsoTimestamp, PageQuery } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export type FileEntryKind = 'folder' | 'file';

/** A folder or a file. Folders carry `itemCount`; files carry `mimeType`, `sizeBytes` and `url`. */
export interface FileEntry {
  readonly id: Id;
  readonly kind: FileEntryKind;
  readonly name: string;
  /** The folder it is in; null at the top level. */
  readonly parentId: Id | null;
  /** Files only (null for folders). */
  readonly mimeType: string | null;
  readonly sizeBytes: number | null;
  /** Remote URL, loaded through the media proxy (`ApiClient.fetchImage`); null for folders and while processing. */
  readonly url: string | null;
  /** Images only, in pixels (null otherwise). */
  readonly width: number | null;
  readonly height: number | null;
  /** Folders only: how many entries are directly inside (null for files). */
  readonly itemCount: number | null;
  readonly ownerId: Id;
  /** The owner's display name, denormalised for lists. */
  readonly ownerName: string;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
}

/** The orders a listing can come in. Folders always come before files. */
export type FileSort = 'name' | 'updated' | 'size';

/**
 * A page of a listing. Display order: folders first, then by `sort` — `name` A → Z, `updated` newest first,
 * `size` largest first — then id. As for every collection, each page's `data` is in the collection's ascending
 * order, which is the reverse of the display order, and no cursor returns the top of the listing: a client
 * reverses each page and follows `prevCursor` (`before`) for the rest (docs/api-contract.md › Pagination).
 */
export interface ListFilesQuery extends PageQuery {
  /** The folder to list; absent = the top level. */
  readonly folderId?: Id;
  /** Name search (case-insensitive substring) across every folder; `folderId` is then ignored. */
  readonly q?: string;
  /** Default `name`. */
  readonly sort?: FileSort;
  /** Only this person's files, across every folder (no folders listed). */
  readonly ownerId?: Id;
  /** Every file in every folder, and no folders: for apps that turn folders off. */
  readonly flat?: boolean;
}

/** A single entry with the folders above it (for breadcrumbs). */
export interface FileDetails extends FileEntry {
  /** From the top level down to the entry's parent (empty at the top level). */
  readonly ancestors: readonly FolderRef[];
}

export interface FolderRef {
  readonly id: Id;
  readonly name: string;
}

/** PATCH /v1/files/:fileId: a new name (unique in its folder; blank is a `validation` error). */
export interface RenameFileRequest {
  readonly name: string;
}

/** POST /v1/folders: a new, empty folder (`parentId` null = the top level). */
export interface CreateFolderRequest {
  readonly name: string;
  readonly parentId: Id | null;
}

/** POST /v1/files: file a finished upload (an `Attachment` id) into a folder. */
export interface CreateFileRequest {
  readonly attachmentId: Id;
  readonly folderId: Id | null;
}

// @gen:types

export const filesApi = defineApi({
  endpoints: {
    listFiles: endpoint.get('/v1/files').query<ListFilesQuery>().returns<CursorPage<FileEntry>>(),
    getFile: endpoint.get('/v1/files/:fileId').returns<FileDetails>(),
    renameFile: endpoint.patch('/v1/files/:fileId').body<RenameFileRequest>().returns<FileEntry>(),
    /** Deleting a folder deletes everything inside it. */
    deleteFile: endpoint.delete('/v1/files/:fileId').returns<null>(),
    createFolder: endpoint.post('/v1/folders').body<CreateFolderRequest>().returns<FileEntry>(),
    createFile: endpoint.post('/v1/files').body<CreateFileRequest>().returns<FileEntry>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listFiles: (query: ListFilesQuery, options?: RequestOptions) => request('listFiles', { query }, options),
    getFile: (fileId: Id, options?: RequestOptions) => request('getFile', { path: { fileId } }, options),
    renameFile: (fileId: Id, body: RenameFileRequest, options?: RequestOptions) =>
      request('renameFile', { path: { fileId }, body }, options),
    deleteFile: (fileId: Id, options?: RequestOptions) => request('deleteFile', { path: { fileId } }, options),
    createFolder: (body: CreateFolderRequest, options?: RequestOptions) => request('createFolder', { body }, options),
    createFile: (body: CreateFileRequest, options?: RequestOptions) => request('createFile', { body }, options),
    // @gen:client
  }),
});
