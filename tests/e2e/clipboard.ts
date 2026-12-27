/**
 * What the app put on the clipboard, in every engine. Reading the clipboard back needs Chromium's `clipboard-read`
 * grant, which Playwright has no equivalent of in Firefox or WebKit. There, every `navigator.clipboard.writeText`
 * call's text is recorded on its way in (an init script, so install this before the page loads) and the real write
 * still happens: the app's copy succeeds or fails exactly as it would, and the test reads the text it handed over.
 */
import type { BrowserContext, Page } from '@playwright/test';

interface RecordedClipboard {
  readonly __clipboardWrites: string[];
}

/** Records every `navigator.clipboard.writeText` call's text, then lets the real write happen. */
function recordClipboardWrites(): void {
  const writes: string[] = [];
  Object.assign(window, { __clipboardWrites: writes });
  const clipboard = navigator.clipboard as Clipboard | undefined;
  if (clipboard === undefined) return;
  const write = clipboard.writeText.bind(clipboard);
  clipboard.writeText = (text: string) => {
    writes.push(text);
    return write(text);
  };
}

/**
 * Prepares `page` and returns a reader of the text last copied: the real clipboard in Chromium, the last recorded
 * write elsewhere ('' before anything was copied). Call before the page navigates.
 */
export async function clipboardReader(
  page: Page,
  context: BrowserContext,
  browserName: string,
): Promise<() => Promise<string>> {
  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    return () => page.evaluate(() => navigator.clipboard.readText());
  }
  await page.addInitScript(recordClipboardWrites);
  return () => page.evaluate(() => (window as unknown as RecordedClipboard).__clipboardWrites.at(-1) ?? '');
}
