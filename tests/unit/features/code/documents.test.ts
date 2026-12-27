/**
 * The Code tab's document model (the editor's one seam, src/features/code/state/documents.ts): loads, edits, saves
 * against the etag, conflicts instead of overwriting, reloads clean files that changed on disk, and keeps the
 * language server's copy in sync.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../../../../src/api/index.ts';
import type { CodeFile } from '../../../../src/api/contract/index.ts';
import type { CodeWorkspaceBackend, WorkspaceLanguage } from '@cuckcode/ui/code';
import { createDocumentModel, isDirty, LSP_CHANGE_DELAY_MS } from '../../../../src/features/code/state/documents.ts';

afterEach(() => {
  vi.useRealTimers();
});

const file = (path: string, content: string, etag: string): CodeFile => ({
  path,
  content,
  etag,
  size: content.length,
  binary: false,
  encoding: 'utf-8',
  lineEnding: 'lf',
  totalLines: content.split('\n').length,
  startLine: 1,
  endLine: 1,
  truncated: false,
  language: null,
});

function fakeBackend(files: Map<string, { content: string; etag: string }>, language: WorkspaceLanguage | null = null) {
  let version = 0;
  const backend = {
    kind: 'server',
    projectId: 'p',
    language,
    readFile: vi.fn((path: string) => {
      const entry = files.get(path);
      return entry ? Promise.resolve(file(path, entry.content, entry.etag)) : Promise.reject(new Error('missing'));
    }),
    writeFile: vi.fn(({ path, content, baseEtag }: { path: string; content: string; baseEtag: string | null }) => {
      const entry = files.get(path);
      if (entry && entry.etag !== baseEtag) {
        return Promise.reject(new ApiRequestError({ code: 'conflict', message: '', retryable: false, requestId: '' }));
      }
      version += 1;
      const etag = `e${String(version)}`;
      files.set(path, { content, etag });
      return Promise.resolve({ path, etag, size: content.length, created: entry === undefined });
    }),
  };
  return backend as typeof backend & CodeWorkspaceBackend;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the document model', () => {
  it('opens a file, tracks unsaved edits and saves against the etag it read', async () => {
    const files = new Map([['a.ts', { content: 'one', etag: 'e0' }]]);
    const backend = fakeBackend(files);
    const model = createDocumentModel(backend);
    const seen = vi.fn();
    model.subscribe('a.ts', seen);
    model.open('a.ts');
    expect(model.get('a.ts')?.status).toBe('loading');
    await settle();
    expect(model.get('a.ts')).toMatchObject({ status: 'ready', value: 'one', etag: 'e0' });
    model.edit('a.ts', 'two');
    expect(isDirty(model.get('a.ts'))).toBe(true);
    await model.save('a.ts');
    expect(backend.writeFile.mock.calls).toEqual([[{ path: 'a.ts', content: 'two', baseEtag: 'e0' }]]);
    expect(model.get('a.ts')).toMatchObject({ saved: 'two', etag: 'e1', conflict: false });
    expect(isDirty(model.get('a.ts'))).toBe(false);
    expect(seen).toHaveBeenCalled();
  });

  it('a stale etag is a conflict, never a silent overwrite; "keep mine" writes over the latest version', async () => {
    const files = new Map([['a.ts', { content: 'one', etag: 'e0' }]]);
    const backend = fakeBackend(files);
    const model = createDocumentModel(backend);
    model.open('a.ts');
    await settle();
    model.edit('a.ts', 'mine');
    files.set('a.ts', { content: 'theirs', etag: 'other' });
    await expect(model.save('a.ts')).rejects.toBeInstanceOf(ApiRequestError);
    expect(model.get('a.ts')?.conflict).toBe(true);
    // While in conflict a plain save does nothing.
    await model.save('a.ts');
    expect(backend.writeFile.mock.calls).toHaveLength(1);
    await model.save('a.ts', { overwrite: true });
    expect(files.get('a.ts')?.content).toBe('mine');
    expect(model.get('a.ts')?.conflict).toBe(false);
  });

  it('a change on disk reloads a clean document and marks a dirty one in conflict (not its own save)', async () => {
    const files = new Map([
      ['clean.ts', { content: 'a', etag: 'c0' }],
      ['dirty.ts', { content: 'b', etag: 'd0' }],
    ]);
    const model = createDocumentModel(fakeBackend(files));
    model.open('clean.ts');
    model.open('dirty.ts');
    await settle();
    model.edit('dirty.ts', 'b, edited');
    // Its own save echoing back: the etag is the one it holds, so no conflict.
    model.externalChange(['dirty.ts']);
    await settle();
    expect(model.get('dirty.ts')?.conflict).toBe(false);
    files.set('clean.ts', { content: 'a2', etag: 'c1' });
    files.set('dirty.ts', { content: 'b2', etag: 'd1' });
    model.externalChange([]);
    await settle();
    expect(model.get('clean.ts')).toMatchObject({ value: 'a2', etag: 'c1' });
    expect(model.get('dirty.ts')).toMatchObject({ value: 'b, edited', conflict: true });
    await model.reload('dirty.ts');
    expect(model.get('dirty.ts')).toMatchObject({ value: 'b2', conflict: false });
  });

  it('keeps the language server in sync: open, debounced changes with increasing versions, close', async () => {
    vi.useFakeTimers();
    const language = {
      diagnostics: vi.fn(),
      onDiagnostics: vi.fn(),
      open: vi.fn(),
      change: vi.fn(),
      close: vi.fn(),
      request: vi.fn(),
    } satisfies WorkspaceLanguage;
    const model = createDocumentModel(fakeBackend(new Map([['a.ts', { content: 'x', etag: 'e' }]]), language));
    model.open('a.ts');
    await vi.runAllTimersAsync();
    expect(language.open).toHaveBeenCalledWith('a.ts', 'x', 1);
    model.edit('a.ts', 'xy');
    model.edit('a.ts', 'xyz');
    expect(language.change).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(LSP_CHANGE_DELAY_MS);
    expect(language.change).toHaveBeenCalledTimes(1);
    expect(language.change).toHaveBeenCalledWith('a.ts', 'xyz', 2);
    model.close('a.ts');
    expect(language.close).toHaveBeenCalledWith('a.ts');
    expect(model.get('a.ts')).toBeUndefined();
  });

  it('a file that cannot load is an error state, and reload tries again', async () => {
    const files = new Map<string, { content: string; etag: string }>();
    const model = createDocumentModel(fakeBackend(files));
    model.open('gone.ts');
    await settle();
    expect(model.get('gone.ts')?.status).toBe('error');
    files.set('gone.ts', { content: 'back', etag: 'e' });
    await model.reload('gone.ts');
    expect(model.get('gone.ts')).toMatchObject({ status: 'ready', value: 'back' });
  });
});
