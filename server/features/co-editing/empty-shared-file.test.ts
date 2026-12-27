/** A new empty file that became a shared copy can still get its first content (backlog empty-shared-file-stuck). */
import { describe, expect, it } from 'vitest';
import { etagOf, type CoEditDiskPort } from './ports.ts';
import { SharedFile } from './shared-file.ts';

function emptyFile(): SharedFile {
  const disk: CoEditDiskPort = {
    read: () => Promise.resolve({ text: '', etag: etagOf('') }),
    write: (_file, text) => Promise.resolve({ etag: etagOf(text) }),
  };
  const file = new SharedFile({
    projectId: 'p',
    path: 'new.ts',
    featureId: 'f',
    root: '/nowhere',
    initial: { text: '', etag: etagOf('') },
    disk,
    git: null,
    checks: null,
    overlay: () => new Map(),
    now: () => 0,
  });
  file.join('a', 'A');
  return file;
}

describe('an empty shared file', () => {
  it('takes a range insert inside a 0..0 claim', () => {
    const file = emptyFile();
    const claim = file.claim('a', { start: 0, end: 0, revision: 0 });
    file.edit('a', { from: 0, to: 0, insert: 'hello\n', revision: 0 });
    expect(claim.start).toBe(0);
    expect(file.text).toBe('hello\n');
  });

  it('takes an empty oldText through a claim, and says how the claim is taken', () => {
    const file = emptyFile();
    const claim = file.claim('a', { excerpt: '' });
    file.edit('a', { claimId: claim.id, oldText: '', newText: 'hello\n' });
    expect(file.text).toBe('hello\n');
  });

  it('refuses an empty oldText on a file with text', () => {
    const file = emptyFile();
    const claim = file.claim('a', { start: 0, end: 0, revision: 0 });
    file.edit('a', { from: 0, to: 0, insert: 'x', revision: 0 });
    const again = file.claim('a', { excerpt: 'x' });
    expect(() => file.edit('a', { claimId: again.id, oldText: '', newText: 'y' })).toThrow();
    expect(claim.id).not.toBe(again.id);
  });
});
