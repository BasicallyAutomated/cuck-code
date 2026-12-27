/**
 * The browser's folder picker (`<input type="file" webkitdirectory>`), made on demand: the UI library has no folder
 * field, and an element made here never renders. Answers the folder's name and its files with paths relative to it
 * (the picker names each file from the folder itself: `shop/src/a.ts` becomes `src/a.ts`), or null when cancelled.
 */
export interface PickedFolder {
  readonly name: string;
  readonly files: readonly { readonly path: string; readonly file: File }[];
}

/** Paths relative to the folder (its own name dropped), from the picker's `webkitRelativePath`s. */
export function relativeToFolder(files: readonly File[]): PickedFolder | null {
  if (files.length === 0) return null;
  const first = files[0]?.webkitRelativePath ?? '';
  const name = first.split('/')[0] ?? '';
  const out = files.map((file) => {
    const parts = (file.webkitRelativePath || file.name).split('/');
    return { path: (parts.length > 1 ? parts.slice(1) : parts).join('/'), file };
  });
  return { name: name === '' ? 'folder' : name, files: out };
}

export function pickFolder(): Promise<PickedFolder | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.webkitdirectory = true;
    input.addEventListener('change', () => {
      resolve(relativeToFolder([...(input.files ?? [])]));
    });
    input.addEventListener('cancel', () => {
      resolve(null);
    });
    input.click();
  });
}
