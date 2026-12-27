/**
 * The files of a drop on the file tree, each with the path it gets under the folder it was dropped on: a dropped
 * file is its own name, a dropped folder brings its files at their paths inside it (`docs/a.md`), where the browser
 * lets a page read a dropped folder (`webkitGetAsEntry`; every current engine does). Where it cannot, the drop's
 * plain files are used. The entries are taken while the drop event runs (they are unreadable after it).
 */

/** One file to upload, at its path relative to the folder it goes into. */
export interface DroppedFile {
  readonly path: string;
  readonly file: File;
}

/** What one drop gives: its files, how many were left out past the cap, and the `.git` folders not read at all. */
export interface DroppedSet {
  readonly files: DroppedFile[];
  readonly leftOut: number;
  /** `.git` folders (a repository's own files) skipped unread: the project would refuse every one of them. */
  readonly gitSkipped: number;
}

/** Whether a dropped entry is Git's own (`.git`, also as Windows spells it with trailing dots or spaces). */
export const isGitEntry = (name: string): boolean => name.replace(/[. ]+$/, '').toLowerCase() === '.git';

/** At most this many files are taken from one dropped folder (the rest are counted, never read). */
export const MAX_DROPPED_FILES = 1000;

const fileOf = (entry: FileSystemFileEntry): Promise<File> =>
  new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });

/** Every entry of a folder (a reader answers in batches until an empty one). */
async function entriesOf(folder: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = folder.createReader();
  const out: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) return out;
    out.push(...batch);
  }
}

const isFile = (entry: FileSystemEntry): entry is FileSystemFileEntry => entry.isFile;
const isFolder = (entry: FileSystemEntry): entry is FileSystemDirectoryEntry => entry.isDirectory;

/** Takes the drop's entries now; resolves to its files (and how many were left out past MAX_DROPPED_FILES). */
export function droppedFiles(data: DataTransfer): Promise<DroppedSet> {
  const entries = [...data.items]
    .filter((item) => item.kind === 'file')
    .map((item) => (typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null));
  const files = [...data.files].map((file) => ({ path: file.name, file }));
  const plain: DroppedSet = {
    files: files.slice(0, MAX_DROPPED_FILES),
    leftOut: Math.max(0, files.length - MAX_DROPPED_FILES),
    gitSkipped: 0,
  };
  // No entry API (or nothing it could read): the drop's own files, by name.
  if (entries.length === 0 || entries.some((entry) => entry === null)) return Promise.resolve(plain);
  // An entry that cannot be read (a file the page built itself, as the Linux desktop app does for a file manager's
  // drop: src/platform/tauri/file-drop.ts, has no file behind its entry): the drop's own files.
  return walk(entries.filter((entry): entry is FileSystemEntry => entry !== null)).catch(() => plain);
}

export async function walk(roots: readonly FileSystemEntry[]): Promise<DroppedSet> {
  const files: DroppedFile[] = [];
  let leftOut = 0;
  let gitSkipped = 0;
  const queue: { entry: FileSystemEntry; path: string }[] = roots.map((entry) => ({ entry, path: entry.name }));
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (isGitEntry(next.entry.name)) {
      // A repository's `.git` (or a submodule's `.git` file): never read, never uploaded (the server refuses it).
      gitSkipped += 1;
    } else if (isFile(next.entry)) {
      if (files.length >= MAX_DROPPED_FILES) leftOut += 1;
      else files.push({ path: next.path, file: await fileOf(next.entry) });
    } else if (isFolder(next.entry)) {
      const base = next.path;
      for (const child of await entriesOf(next.entry)) queue.push({ entry: child, path: `${base}/${child.name}` });
    }
  }
  return { files, leftOut, gitSkipped };
}
