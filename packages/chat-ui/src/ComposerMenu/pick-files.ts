/**
 * The browser's file picker, made on demand for the composer's Add menu ("Files from this device", "Photo"): the
 * element never renders, so the menu item opens the picker directly (no drop area in between). `capture` asks a
 * phone for its camera (`environment`: the rear one). Answers the picked files, or an empty list when cancelled.
 */
export interface PickFilesOptions {
  readonly accept?: string;
  readonly multiple?: boolean;
  readonly capture?: 'user' | 'environment';
}

export function pickFiles({ accept, multiple = true, capture }: PickFilesOptions = {}): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = multiple;
    if (accept !== undefined) input.accept = accept;
    if (capture !== undefined) input.setAttribute('capture', capture);
    input.addEventListener('change', () => {
      resolve([...(input.files ?? [])]);
    });
    input.addEventListener('cancel', () => {
      resolve([]);
    });
    input.click();
  });
}
