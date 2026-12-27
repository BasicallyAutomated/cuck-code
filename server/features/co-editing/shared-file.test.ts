/**
 * Two agents releasing a shared copy with `write` at once (A4g.9): the disk ends with the copy's text, both edits in
 * it. The stand-in disk checks the etag before a slow first write lands, the way ./ports.ts's `localDisk` reads the
 * file before writing it, so two overlapping writes both pass and the earlier text, written last, used to win.
 */
import { describe, expect, it } from 'vitest';
import { DiskConflict, etagOf, type CoEditDiskPort } from './ports.ts';
import { SharedFile } from './shared-file.ts';

const START = 'export const a = 1;\nexport const b = 1;\n';
const BOTH = 'export const a = 2;\nexport const b = 2;\n';

function slowFirstDisk(): { port: CoEditDiskPort; text: () => string } {
  let stored = START;
  let calls = 0;
  const port: CoEditDiskPort = {
    read: () => Promise.resolve({ text: stored, etag: etagOf(stored) }),
    async write(_file, text, baseEtag) {
      const now = stored;
      calls += 1;
      if (calls === 1) await new Promise((resolve) => setTimeout(resolve, 30));
      if (etagOf(now) !== baseEtag) throw new DiskConflict('a.ts');
      stored = text;
      return { etag: etagOf(text) };
    },
  };
  return { port, text: () => stored };
}

describe('a shared copy written by two agents at once', () => {
  it('reaches the disk with both edits', async () => {
    const disk = slowFirstDisk();
    const file = new SharedFile({
      projectId: 'p',
      path: 'a.ts',
      featureId: 'f',
      root: '/nowhere',
      initial: { text: START, etag: etagOf(START) },
      disk: disk.port,
      git: null,
      checks: null,
      overlay: () => new Map(),
      now: () => 0,
    });
    file.join('a', 'A');
    file.join('b', 'B');
    const a = file.claim('a', { excerpt: 'export const a = 1;' });
    file.edit('a', { claimId: a.id, oldText: 'a = 1', newText: 'a = 2' });
    const first = file.write('a');
    const b = file.claim('b', { excerpt: 'export const b = 1;' });
    file.edit('b', { claimId: b.id, oldText: 'b = 1', newText: 'b = 2' });
    const second = file.write('b');
    await Promise.all([first, second]);
    expect(disk.text()).toBe(BOTH);
  });
});
