/**
 * backlog copy-files-large-file-takes-batch-down: a big file that stalls on a hub agent fails by itself (its own
 * deadline, scaled to its size), says which step stalled and how many bytes got through, and the small file beside
 * it still lands (small files go first).
 */
import { describe, expect, it } from 'vitest';
import { copyFiles, type FileHost } from '../../../../packages/agent-runtime/src/tools/machines/copy.ts';
import { createHash } from 'node:crypto';

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function memory(files: Map<string, Buffer>, hang?: (path: string) => boolean): FileHost {
  const never = (signal: AbortSignal): Promise<never> =>
    new Promise((_, reject) => {
      signal.addEventListener(
        'abort',
        () => {
          reject(new Error('stopped'));
        },
        { once: true },
      );
    });
  return {
    label: 'buildhost',
    chunkBytes: 1024 * 1024,
    list(path) {
      const rows = [...files].map(([p, b]) => ({ path: p.replace(`${path}/`, ''), size: b.length, executable: false }));
      return Promise.resolve({ kind: 'dir', files: rows.sort((a, b) => a.path.localeCompare(b.path)) });
    },
    size(path) {
      return Promise.resolve(files.get(path)?.length ?? null);
    },
    sha256(path, _signal, bytes) {
      const data = files.get(path);
      return Promise.resolve(data === undefined ? null : sha(bytes === undefined ? data : data.subarray(0, bytes)));
    },
    read(path, offset, length) {
      return Promise.resolve((files.get(path) ?? Buffer.alloc(0)).subarray(offset, offset + length));
    },
    async append(path, bytes, signal) {
      if (hang?.(path) === true) return never(signal);
      files.set(path, Buffer.concat([files.get(path) ?? Buffer.alloc(0), bytes]));
    },
    truncate(path) {
      files.set(path, Buffer.alloc(0));
      return Promise.resolve();
    },
    commit(from, to) {
      files.set(to, files.get(from) ?? Buffer.alloc(0));
      files.delete(from);
      return Promise.resolve();
    },
    remove(path) {
      files.delete(path);
      return Promise.resolve();
    },
    close: () => Promise.resolve(),
  };
}

describe('copy_files with a stalled big file', () => {
  it('fails the big file alone, says where it stalled, and the small file lands', async () => {
    const from = new Map<string, Buffer>([
      ['src/a-big.bundle', Buffer.alloc(9 * 1024 * 1024, 7)],
      ['src/b-small.patch', Buffer.from('diff')],
    ]);
    const to = new Map<string, Buffer>();
    const target = memory(to, (path) => path.includes('big'));
    const report = await copyFiles(memory(from), 'src', target, 'dst', {
      signal: new AbortController().signal,
      fileDeadlineMs: () => 150,
    });
    expect(to.get('dst/b-small.patch')?.toString()).toBe('diff');
    expect(report.failed).toHaveLength(1);
    expect(report.failed[0]?.path).toBe('a-big.bundle');
    expect(report.failed[0]?.error).toMatch(/sending/);
    expect(report.failed[0]?.error).toMatch(/0 of 9437184 bytes/);
    expect(report.failed[0]?.error).toMatch(/git/);
  }, 5000);
});
