/**
 * Stub data for Files: ALL of its mock data lives here, keyed by endpoint id (the `?mock=` grammar picks a
 * variant). A small tree of folders, pictures, PDFs, documents, spreadsheets and media with realistic sizes,
 * owned by the signed-in user and the people of src/mocks/people.mock.ts. Names are data. Timestamps are fixed
 * relative to MOCK_EPOCH_MS, so every run is reproducible.
 */
import type { CursorPage, FileDetails, FileEntry, FileSort, Person } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import { descendingKey, wholePage, type SortKey } from './paginate.ts';
import { MOCK_ME, MOCK_PEOPLE } from './people.mock.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const HOUR_MS = 60 * 60_000;
const KB = 1_000;
const MB = 1_000_000;

const MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  md: 'text/markdown',
  mp4: 'video/mp4',
  m4a: 'audio/mp4',
  zip: 'application/zip',
  glb: 'model/gltf-binary',
} as const;

type Ext = keyof typeof MIME;

const OWNERS: readonly Person[] = [MOCK_ME, ...MOCK_PEOPLE];

/** One folder of the tree: its entries are folders (nested) or files [name, extension, size, hours ago, owner, pixels]. */
interface FolderSpec {
  readonly id: string;
  readonly name: string;
  readonly hoursAgo: number;
  readonly owner: number;
  readonly entries: readonly (FolderSpec | FileSpec)[];
}
type FileSpec = readonly [
  name: string,
  ext: Ext,
  sizeBytes: number,
  hoursAgo: number,
  owner: number,
  pixels?: readonly [number, number],
];

const TREE: readonly (FolderSpec | FileSpec)[] = [
  {
    id: 'folder-brand',
    name: 'Brand assets',
    hoursAgo: 30,
    owner: 1,
    entries: [
      ['logo-primary', 'png', 184 * KB, 30, 1, [1200, 1200]],
      ['logo-mark', 'png', 48 * KB, 31, 1, [512, 512]],
      ['Brand guidelines 2026', 'pdf', 4.8 * MB, 52, 1],
      {
        id: 'folder-photos',
        name: 'Photography',
        hoursAgo: 75,
        owner: 0,
        entries: [
          ['harbour-at-dawn', 'jpg', 2.9 * MB, 75, 0, [3840, 2560]],
          ['team-offsite', 'jpg', 3.6 * MB, 120, 2, [4032, 3024]],
          ['studio-portraits', 'jpg', 2.2 * MB, 140, 1, [3000, 2000]],
          ['coastline', 'webp', 640 * KB, 160, 0, [2400, 1600]],
        ],
      },
    ],
  },
  {
    id: 'folder-contracts',
    name: 'Contracts',
    hoursAgo: 200,
    owner: 0,
    entries: [
      ['Master services agreement', 'pdf', 1.2 * MB, 200, 0],
      ['NDA – Northwind', 'pdf', 220 * KB, 410, 0],
      ['Vendor terms', 'docx', 88 * KB, 520, 3],
    ],
  },
  {
    id: 'folder-research',
    name: 'Research',
    hoursAgo: 12,
    owner: 3,
    entries: [
      ['Interview notes', 'docx', 64 * KB, 12, 3],
      ['Survey results Q3', 'xlsx', 412 * KB, 26, 3],
      ['Usability findings', 'pdf', 2.1 * MB, 48, 2],
      {
        id: 'folder-recordings',
        name: 'Recordings',
        hoursAgo: 90,
        owner: 3,
        entries: [
          ['session-01', 'm4a', 18.4 * MB, 90, 3],
          ['session-02', 'm4a', 21 * MB, 92, 3],
        ],
      },
    ],
  },
  { id: 'folder-archive', name: 'Archive', hoursAgo: 900, owner: 0, entries: [] },
  ['Quarterly report', 'pdf', 3.4 * MB, 3, 0],
  ['Roadmap 2027', 'pptx', 7.9 * MB, 20, 2],
  ['Budget forecast', 'xlsx', 286 * KB, 44, 0],
  ['whiteboard-sketch', 'png', 1.4 * MB, 6, 1, [2048, 1536]],
  ['Meeting notes', 'md', 12 * KB, 1, 0],
  ['product-demo', 'mp4', 48 * MB, 66, 2],
  ['release-assets', 'zip', 126 * MB, 300, 2],
  ['Onboarding checklist', 'docx', 54 * KB, 700, 0],
  // A 3D model (CAPABILITIES.threeD.modelViewer previews it): the model proxy answers the generated lamp.
  ['Desk lamp', 'glb', 22.3 * KB, 9, 1],
];

const isFolder = (spec: FolderSpec | FileSpec): spec is FolderSpec => !Array.isArray(spec);
const at = (hoursAgo: number): string => new Date(MOCK_EPOCH_MS - hoursAgo * HOUR_MS).toISOString();
const ownerOf = (index: number): Person => OWNERS[index] ?? MOCK_ME;
const slug = (name: string): string =>
  name
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** The remote URL of a stored file (the media proxy answers it for images). */
export const fileUrlOf = (id: string): string => `https://example.com/files/${id}`;

function flatten(specs: readonly (FolderSpec | FileSpec)[], parentId: string | null, into: FileEntry[]): void {
  for (const spec of specs) {
    if (isFolder(spec)) {
      const owner = ownerOf(spec.owner);
      into.push({
        id: spec.id,
        kind: 'folder',
        name: spec.name,
        parentId,
        mimeType: null,
        sizeBytes: null,
        url: null,
        width: null,
        height: null,
        itemCount: spec.entries.length,
        ownerId: owner.id,
        ownerName: owner.displayName,
        createdAt: at(spec.hoursAgo + 240),
        updatedAt: at(spec.hoursAgo),
      });
      flatten(spec.entries, spec.id, into);
      continue;
    }
    const [name, ext, sizeBytes, hoursAgo, ownerIndex, pixels] = spec;
    const owner = ownerOf(ownerIndex);
    const id = `file-${slug(name)}`;
    into.push({
      id,
      kind: 'file',
      name: `${name}.${ext}`,
      parentId,
      mimeType: MIME[ext],
      sizeBytes: Math.round(sizeBytes),
      url: fileUrlOf(id),
      width: pixels?.[0] ?? null,
      height: pixels?.[1] ?? null,
      itemCount: null,
      ownerId: owner.id,
      ownerName: owner.displayName,
      createdAt: at(hoursAgo + 48),
      updatedAt: at(hoursAgo),
    });
  }
}

/** Every folder and file, parents before their children. */
export function generateFiles(): FileEntry[] {
  const entries: FileEntry[] = [];
  flatten(TREE, null, entries);
  return entries;
}

/**
 * A listing's sort key in the contract's ascending order (the reverse of the display order: folders first, then
 * names A → Z, newest first or largest first, then id).
 */
export function fileSortKey(sort: FileSort): (entry: FileEntry) => SortKey {
  return (entry) => {
    const rank = entry.kind === 'folder' ? 0 : 1;
    const name = entry.name.toLowerCase();
    if (sort === 'updated') return descendingKey([rank, -Date.parse(entry.updatedAt), name, entry.id]);
    if (sort === 'size') return descendingKey([rank, -(entry.sizeBytes ?? 0), name, entry.id]);
    return descendingKey([rank, name, entry.id]);
  };
}

/** What the mock refuses on its own (not scenario variants). */
export const filesErrors = {
  notFound: apiError('not_found', 'File or folder not found.', 'mock-req-not-found-file', false),
  blankName: apiError('validation', 'A name must not be blank.', 'mock-req-validation-name', false),
  nameTaken: apiError('conflict', 'That name is already used in this folder.', 'mock-req-conflict-name', false),
  notAFolder: apiError('validation', 'The parent is not a folder.', 'mock-req-validation-parent', false),
  attachmentNotFound: apiError('not_found', 'Upload not found.', 'mock-req-not-found-attachment', false),
};

/** The owner of everything created in this session (the signed-in user). */
export const FILES_OWNER = MOCK_ME;

export function createFilesMocks() {
  const entries = generateFiles();
  const sample = entries.find((entry) => entry.kind === 'file');
  const folder = entries.find((entry) => entry.kind === 'folder');
  if (!sample || !folder) throw new Error('files.mock: the tree needs a file and a folder');
  const details: FileDetails = { ...sample, ancestors: [] };
  return {
    /** `populated` holds every entry (the handler lists one folder of it); `empty` an empty drive. */
    listFiles: {
      populated: wholePage(entries),
      empty: wholePage<FileEntry>([]),
      error: apiError('unavailable', 'Files are temporarily unavailable.', 'mock-req-list-files', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CursorPage<FileEntry>>,
    getFile: {
      populated: details,
      empty: details,
      error: apiError('unavailable', 'Files are temporarily unavailable.', 'mock-req-get-file', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<FileDetails>,
    renameFile: {
      success: sample,
      error: apiError('server', 'The file could not be renamed.', 'mock-req-rename-file', true),
    } satisfies MockMutationVariants<FileEntry>,
    deleteFile: {
      success: null,
      error: apiError('server', 'The file could not be deleted.', 'mock-req-delete-file', true),
    } satisfies MockMutationVariants<null>,
    createFolder: {
      success: folder,
      error: apiError('server', 'The folder could not be created.', 'mock-req-create-folder', true),
    } satisfies MockMutationVariants<FileEntry>,
    createFile: {
      success: sample,
      error: apiError('server', 'The file could not be saved.', 'mock-req-create-file', true),
    } satisfies MockMutationVariants<FileEntry>,
    // @gen:mock-variants
  };
}
