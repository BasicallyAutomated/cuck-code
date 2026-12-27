/**
 * A project upload outlives the Files panel (2026-12-20): the panel's unmount cancelled every upload in flight (a side panel switched, a phone opening a file),
 * and the cancel deleted it on the server with no word. Now an upload is kept with the project's workspace backend: it
 * goes on when the panel closes, the panel shows it again (with its progress) when it opens, and only the person's own
 * Cancel stops it.
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApiClient } from '../../../../src/api/index.ts';
import { useTreeUploads } from '../../../../src/features/code/views/tree-adds/use-tree-uploads.ts';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';

afterEach(cleanup);

function setup() {
  const cancelled: string[] = [];
  const backend = {
    listDir: () => Promise.resolve({ entries: [] }),
    // A big upload still on its way: it never settles in this test, and reports a third done.
    uploadFile: (_file: File, target: { readonly path: string }, onProgress: (progress: number) => void) => {
      onProgress(0.3);
      return {
        done: new Promise(() => undefined),
        cancel: () => {
          cancelled.push(target.path);
        },
      };
    },
  } as unknown as CodeWorkspaceBackend;
  const api = new Proxy({} as ApiClient, {
    get: (_target, property) => {
      if (property === 'subscribe') return () => () => undefined;
      if (property === 'getUploadLimits')
        return () =>
          Promise.resolve({
            effective: {
              uploadMaxBytes: 0,
              storageQuotaBytes: 0,
              importMaxBytes: 0,
              importMaxFiles: 0,
              importDeadlineSeconds: 0,
            },
          });
      return () => Promise.reject(new Error('not in this test'));
    },
  });
  const services = createTestServices({ api });
  const wrapper = ({ children }: { readonly children: ReactNode }) => (
    <TestProviders services={services}>{children}</TestProviders>
  );
  const panel = () =>
    renderHook(() => useTreeUploads({ backend, refresh: () => undefined, openFile: () => undefined }), { wrapper });
  return { cancelled, panel };
}

describe('a project upload outlives the Files panel', () => {
  it('goes on when the panel closes, shows again with its progress when it opens, and stops only on Cancel', async () => {
    const { cancelled, panel } = setup();
    const first = panel();
    await act(async () => {
      void first.result.current.start('.', [{ path: 'big.bin', file: new File(['x'], 'big.bin') }]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(first.result.current.items.map((item) => item.name)).toEqual(['big.bin']);

    // The panel closes (another side panel; a phone opening a file): nothing is cancelled.
    first.unmount();
    expect(cancelled).toEqual([]);

    // It opens again: the upload is still there, with the progress it had.
    const again = panel();
    const [row] = again.result.current.items;
    expect(row?.name).toBe('big.bin');
    expect(row?.status).toMatchObject({ progress: 0.3 });

    // The person's own Cancel still stops it.
    const cancel = row?.actions?.[0];
    if (cancel === undefined || !('onSelect' in cancel)) throw new Error('no Cancel on the upload');
    act(() => {
      cancel.onSelect();
    });
    expect(cancelled).toEqual(['big.bin']);
    expect(again.result.current.items).toEqual([]);
  });
});
