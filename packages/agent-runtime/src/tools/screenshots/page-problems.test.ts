/**
 * `screenshot_page` returns the page's problems with the picture (2026-11-26: a 3D viewer rendered a blank canvas
 * because a module it imported was never copied, and the picture alone could not say why). The helper prints them on
 * its last line; anything else reads as none.
 */
import { describe, expect, it } from 'vitest';
import { HELPER_SOURCE } from './helper.ts';
import { pageProblems } from './index.ts';

describe('the page problems a screenshot returns', () => {
  it('reads them from the helper’s last line, and nothing from anything else', () => {
    const line = JSON.stringify({ path: 'x.png', width: 1, height: 1, problems: ['not found: /utils/a.js', 7] });
    expect(pageProblems(`noise\n${line}\n`)).toEqual(['not found: /utils/a.js']);
    expect(pageProblems(JSON.stringify({ path: 'x.png' }))).toEqual([]);
    expect(pageProblems('not json')).toEqual([]);
  });

  it('the helper listens for console errors, exceptions and failed loads, and serves files over loopback', () => {
    for (const piece of ['Runtime.exceptionThrown', 'Log.entryAdded', "note('not found: '", "'127.0.0.1'"])
      expect(HELPER_SOURCE).toContain(piece);
    expect(HELPER_SOURCE).not.toContain('pathToFileURL');
  });
});
