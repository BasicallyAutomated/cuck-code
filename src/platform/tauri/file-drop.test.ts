/**
 * The Linux desktop app's file drops (./file-drop.ts): WebKitGTK's withheld `text/uri-list` drag events become file
 * drags for the page's drop areas, and Rust's drop becomes a `drop` with the real files (their bytes read through
 * `read_dropped_file`). jsdom has no DataTransfer or DragEvent: minimal ones stand in.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const { installFileDrop, mimeTypeOf } = await import('./file-drop.ts');

class FakeDataTransfer {
  readonly files: File[] = [];
  readonly types: string[] = [];
  readonly items = {
    add: (file: File) => {
      this.files.push(file);
      if (!this.types.includes('Files')) this.types.push('Files');
    },
  };
  dropEffect = 'none';
}

class FakeDragEvent extends MouseEvent {
  readonly dataTransfer: FakeDataTransfer | null;
  constructor(type: string, init: MouseEventInit & { dataTransfer?: FakeDataTransfer | null } = {}) {
    super(type, init);
    this.dataTransfer = init.dataTransfer ?? null;
  }
}

beforeAll(() => {
  vi.stubGlobal('DataTransfer', FakeDataTransfer);
  vi.stubGlobal('DragEvent', FakeDragEvent);
});

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  document.body.replaceChildren();
});

/** The webview's own drag event for a file it withholds (marked native for the test). */
function webviewDrag(type: string, target: Element, x = 30, y = 40): FakeDragEvent {
  const transfer = new FakeDataTransfer();
  transfer.types.push('text/uri-list', 'text/html');
  const event = new FakeDragEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    dataTransfer: transfer,
  });
  NATIVE.add(event);
  target.dispatchEvent(event);
  return event;
}

const NATIVE = new WeakSet<Event>();

function fromRust(detail: unknown): void {
  window.dispatchEvent(new CustomEvent('app-file-drag', { detail }));
}

function dropArea(): { readonly zone: HTMLDivElement; readonly seen: string[]; readonly dropped: File[] } {
  const zone = document.createElement('div');
  document.body.append(zone);
  const seen: string[] = [];
  const dropped: File[] = [];
  for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) {
    zone.addEventListener(type, (event) => {
      const drag = event as unknown as FakeDragEvent;
      if (drag.dataTransfer?.types.includes('Files') !== true) return;
      seen.push(type);
      event.preventDefault();
      if (type === 'drop') dropped.push(...drag.dataTransfer.files);
    });
  }
  return { zone, seen, dropped };
}

function install(read: (drop: number, index: number) => Promise<ArrayBuffer>, onError = vi.fn()) {
  stops.push(installFileDrop(window, { read, onError, isNative: (event) => NATIVE.has(event) }));
  return onError;
}

describe('file drops on the Linux desktop app', () => {
  it('a file drag over the page reaches drop areas as one carrying Files, and the drop hands them the bytes', async () => {
    const read = vi.fn((_drop: number, index: number) =>
      Promise.resolve(new TextEncoder().encode(index === 0 ? 'hello' : 'second').buffer),
    );
    install(read);
    const { zone, seen, dropped } = dropArea();
    fromRust({ kind: 'enter', names: ['notes.md', 'b.png'] });
    const over = webviewDrag('dragover', zone);
    // The drop area accepted the file drag, so the webview shows the copy cursor.
    expect(over.defaultPrevented).toBe(true);
    expect(seen).toEqual(['dragover']);
    webviewDrag('dragleave', zone);
    fromRust({
      kind: 'drop',
      id: 7,
      files: [
        { name: 'notes.md', size: 5 },
        { name: 'b.png', size: 6 },
      ],
      skipped: 0,
      x: 30,
      y: 40,
    });
    await vi.waitFor(() => {
      expect(dropped).toHaveLength(2);
    });
    expect(read.mock.calls).toEqual([
      [7, 0],
      [7, 1],
    ]);
    expect(await dropped[0]?.text()).toBe('hello');
    expect(dropped.map((file) => [file.name, file.type])).toEqual([
      ['notes.md', 'text/markdown'],
      ['b.png', 'image/png'],
    ]);
    expect(seen).toEqual(['dragover', 'dragleave', 'dragover', 'drop']);
  });

  it('a drag that holds no file (text, a link) is left alone', () => {
    install(vi.fn());
    const { zone, seen } = dropArea();
    const event = webviewDrag('dragover', zone);
    expect(event.defaultPrevented).toBe(false);
    expect(seen).toEqual([]);
  });

  it('a file that cannot be read is left out, and said', async () => {
    const onError = install(
      vi.fn((_drop: number, index: number) =>
        index === 0 ? Promise.reject(new Error('too-large')) : Promise.resolve(new ArrayBuffer(1)),
      ),
    );
    const { zone, dropped } = dropArea();
    fromRust({ kind: 'enter', names: ['big.bin', 'small.bin'] });
    webviewDrag('dragover', zone);
    fromRust({
      kind: 'drop',
      id: 1,
      files: [
        { name: 'big.bin', size: 9 },
        { name: 'small.bin', size: 1 },
      ],
      skipped: 0,
      x: 0,
      y: 0,
    });
    await vi.waitFor(() => {
      expect(dropped.map((file) => file.name)).toEqual(['small.bin']);
    });
    expect(onError).toHaveBeenCalledWith('unreadable');
  });

  it('after the drag leaves, the webview’s drag events pass through again', () => {
    install(vi.fn());
    const { zone, seen } = dropArea();
    fromRust({ kind: 'enter', names: ['a.txt'] });
    fromRust({ kind: 'leave' });
    webviewDrag('dragover', zone);
    expect(seen).toEqual([]);
  });

  it('guesses the MIME type from the extension, as the webview would', () => {
    expect(mimeTypeOf('photo.JPG')).toBe('image/jpeg');
    expect(mimeTypeOf('Makefile')).toBe('');
  });
});
