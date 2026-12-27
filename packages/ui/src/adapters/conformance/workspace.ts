/**
 * Conformance suite for `CodeWorkspaceBackend` (A1.11): what any implementation of the kit's data adapter must do, whoever
 * runs the tools. A backend passes by passing this file: the server's sandbox over the mock API (and, once A1.13 lands,
 * over the real server), the desktop's local mode on a real folder, the plugin's SSE-and-POST one later.
 *
 * Test-only (imports vitest); not exported from the package index. The caller supplies a project where
 * `src/math.ts` holds `a - b` and `src/format.ts` defines `formatDuration` (the "tiny-math" sample, which both the
 * mock workspace and tests/fixtures/local-project.ts seed).
 */
import { describe, expect, it, vi } from 'vitest';
import type { CodeWorkspaceBackend } from '../transport.ts';

export interface WorkspaceUnderTest {
  readonly backend: CodeWorkspaceBackend;
  /** Ends the backend and removes whatever the case created. */
  readonly cleanup: () => Promise<void>;
}

export function workspaceBackendConformance(label: string, open: () => Promise<WorkspaceUnderTest>): void {
  async function using<T>(run: (backend: CodeWorkspaceBackend) => Promise<T>): Promise<T> {
    const { backend, cleanup } = await open();
    try {
      return await run(backend);
    } finally {
      await backend.dispose();
      await cleanup();
    }
  }

  describe(`${label}: CodeWorkspaceBackend conformance`, () => {
    it('lists the root and a folder, and finds a file by the letters of its path in order', () =>
      using(async (backend) => {
        const root = await backend.listDir(undefined);
        expect(root.entries.map((entry) => entry.path)).toEqual(expect.arrayContaining(['src', 'README.md']));
        const src = await backend.listDir('src');
        expect(src.entries.map((entry) => entry.path)).toEqual(
          expect.arrayContaining(['src/math.ts', 'src/format.ts']),
        );
        expect((await backend.listFiles('mts')).paths).toContain('src/math.ts');
      }));

    it('reads a file with its etag, and refuses a path that is not there with not_found', () =>
      using(async (backend) => {
        const file = await backend.readFile('src/math.ts');
        expect(file.content).toContain('a - b');
        expect(file.etag).not.toBe('');
        await expect(backend.readFile('src/nope.ts')).rejects.toMatchObject({ body: { code: 'not_found' } });
      }));

    it('writes against the etag it read: the new text is read back under a new etag, and a stale etag conflicts', () =>
      using(async (backend) => {
        const file = await backend.readFile('src/math.ts');
        const written = await backend.writeFile({
          path: 'src/math.ts',
          content: file.content.replace('a - b', 'a + b'),
          baseEtag: file.etag,
        });
        expect(written).toMatchObject({ path: 'src/math.ts', created: false });
        expect(written.etag).not.toBe(file.etag);
        const again = await backend.readFile('src/math.ts');
        expect(again.content).toContain('a + b');
        expect(again.etag).toBe(written.etag);
        await expect(
          backend.writeFile({ path: 'src/math.ts', content: 'x', baseEtag: file.etag }),
        ).rejects.toMatchObject({ body: { code: 'conflict' } });
      }));

    it('creates a new file with a null base etag, and refuses to overwrite an existing one that way', () =>
      using(async (backend) => {
        const created = await backend.writeFile({
          path: 'src/new-file.ts',
          content: 'export const x = 1;\n',
          baseEtag: null,
        });
        expect(created.created).toBe(true);
        expect((await backend.readFile('src/new-file.ts')).content).toBe('export const x = 1;\n');
        await expect(
          backend.writeFile({ path: 'src/new-file.ts', content: 'y', baseEtag: null }),
        ).rejects.toMatchObject({ body: { code: 'conflict' } });
      }));

    it('searches the project text, and says which files changed when it saves one', () =>
      using(async (backend) => {
        const found = await backend.search({ q: 'formatDuration' });
        expect(found.matches.map((match) => match.path)).toContain('src/format.ts');
        const changed = vi.fn();
        const off = backend.onFilesChanged(changed);
        const file = await backend.readFile('src/format.ts');
        await backend.writeFile({
          path: 'src/format.ts',
          content: `${file.content}\n// touched\n`,
          baseEtag: file.etag,
        });
        await vi.waitFor(() => {
          expect(changed.mock.calls.flat(2)).toContain('src/format.ts');
        });
        off();
      }));

    it('disposes more than once without error', () =>
      using(async (backend) => {
        await backend.dispose();
        await backend.dispose();
      }));
  });
}
