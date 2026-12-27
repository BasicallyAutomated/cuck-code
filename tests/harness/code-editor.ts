/**
 * Reading a CodeEditor (packages/ui/src/Code/CodeEditor: CodeMirror) in a real browser. Its textbox is a contenteditable
 * whose lines are elements, so `toHaveValue` does not apply: the text is its lines' text joined by newlines. A
 * short document's lines are all drawn; a long one's off-screen lines are not (read only what is near the top).
 */
import { expect, type Locator } from '@playwright/test';

/** The editor's text (its engine loaded: until then the textbox is the plain fallback). */
export async function codeEditorText(textbox: Locator): Promise<string> {
  const lines = textbox.locator('.cm-line');
  await expect(lines.first()).toBeAttached();
  return (await lines.allTextContents()).join('\n');
}

/** Waits until the editor's text matches. */
export async function expectCodeEditorText(textbox: Locator, expected: string | RegExp): Promise<void> {
  const text = expect.poll(() => codeEditorText(textbox));
  if (typeof expected === 'string') await text.toBe(expected);
  else await text.toMatch(expected);
}
