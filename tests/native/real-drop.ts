/**
 * Real right-clicks and real file drops for native specs on Linux (X11 under Xvfb), on top of ./real-input.ts:
 *  - `realRightClick`: XTest button 3 on an element, the trusted path WebKitGTK takes to its context menu;
 *  - `nativePopupCount`: the viewable top-level X windows besides the app's, so a spec sees a native GTK menu (an
 *    override-redirect window) open, which nothing inside the page can;
 *  - `realDropFiles`: a GTK 3 window (tests/native/xtest/dragsrc.c, passed as NATIVE_DRAGSRC) drags files as a file
 *    manager does (`text/uri-list` of host paths) and XTest drags from it onto an element: XDND end to end, the way a
 *    person drops files from Nautilus.
 * Linux only: `realDropUnavailable` says why elsewhere.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { browser } from '@wdio/globals';
import { appWindow, realInputUnavailable, run } from './real-input.ts';

const DRAG_SOURCE = { x: 0, y: 0, width: 120, height: 80 } as const;

/** Why real drops (and right-clicks) are unavailable here, or null when they are. */
export function realDropUnavailable(): string | null {
  if (process.platform !== 'linux')
    return `real right-clicks and file drops need X11 (Linux); on ${process.platform} they skip`;
  const input = realInputUnavailable();
  if (input !== null) return input;
  if ((process.env['NATIVE_DRAGSRC'] ?? '') === '') {
    throw new Error('NATIVE_DRAGSRC is not set: run the native suite through docker/run.sh (it builds dragsrc.c)');
  }
  return null;
}

/** The screen point of `element` (its centre, or `at` in its own box), scrolled into view and hit-tested. */
async function screenPoint(
  element: WebdriverIO.Element,
  at?: { readonly x: number; readonly y: number },
): Promise<{ readonly x: number; readonly y: number }> {
  const win = await appWindow();
  const point = await browser.execute(
    (target: HTMLElement, offset: { readonly x: number; readonly y: number } | null) => {
      target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const rect = target.getBoundingClientRect();
      const x = rect.left + (offset === null ? rect.width / 2 : offset.x);
      const y = rect.top + (offset === null ? rect.height / 2 : offset.y);
      const hit = document.elementFromPoint(x, y);
      return { x, y, hits: hit !== null && target.contains(hit) };
    },
    element,
    at ?? null,
  );
  if (!point.hits) throw new Error('screenPoint: something else is on top of the element there');
  return { x: win.x + Math.round(point.x), y: win.y + Math.round(point.y) };
}

/** A real right-click (X button 3) on `element`, at its centre or at `at` in its box. */
export async function realRightClick(
  element: WebdriverIO.Element,
  at?: { readonly x: number; readonly y: number },
): Promise<void> {
  const point = await screenPoint(element, at);
  run('rclick', String(point.x), String(point.y));
}

/** The viewable top-level windows that are not the app's (a native menu is one while it is open). */
export async function nativePopupCount(): Promise<number> {
  const win = await appWindow();
  return run('windows')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter(([, width, height, x, y]) => !(width === win.width && height === win.height && x === win.x && y === win.y))
    .length;
}

/** Closes whatever popup a right-click left (Escape to the app's own menus, a click elsewhere to a native one). */
export function dismissPopups(): void {
  run('key', 'Escape');
}

function lines(child: ChildProcessWithoutNullStreams): AsyncIterator<string> {
  return createInterface({ input: child.stdout })[Symbol.asyncIterator]();
}

async function nextLine(reader: AsyncIterator<string>, what: string, timeoutMs: number): Promise<string> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`the drag source never said "${what}" within ${String(timeoutMs)} ms`));
    }, timeoutMs);
  });
  try {
    const next = await Promise.race([reader.next(), timeout]);
    if (next.done === true) throw new Error(`the drag source ended before "${what}"`);
    return next.value;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Drops `paths` (host files) on `element` with a real drag from a GTK 3 window, as from a file manager. Resolves once
 * the source has handed the files to the drop target (WebKitGTK asks for them while the pointer is over the app).
 */
export async function realDropFiles(paths: readonly string[], element: WebdriverIO.Element): Promise<void> {
  const target = await screenPoint(element);
  const child = spawn(process.env['NATIVE_DRAGSRC'] ?? '', [String(DRAG_SOURCE.x), String(DRAG_SOURCE.y), ...paths], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', (chunk: Buffer) => {
    errors += chunk.toString();
  });
  const reader = lines(child);
  try {
    const ready = await nextLine(reader, 'ready', 15_000);
    if (ready !== 'ready') throw new Error(`the drag source said "${ready}" (${errors})`);
    run(
      'drag',
      String(DRAG_SOURCE.x + DRAG_SOURCE.width / 2),
      String(DRAG_SOURCE.y + DRAG_SOURCE.height / 2),
      String(target.x),
      String(target.y),
    );
    const handed = await nextLine(reader, 'dragged', 15_000);
    if (!handed.startsWith('dragged')) throw new Error(`the drag source said "${handed}" (${errors})`);
  } finally {
    child.kill('SIGTERM');
  }
}
