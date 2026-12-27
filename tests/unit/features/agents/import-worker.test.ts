/**
 * The import worker over the real RPC runtime (a fake Worker on in-memory ports): it seals every request global
 * before `ready`, parses a file, and the client terminates it after one answer; a worker that fails reads as
 * `unreadable`, never a rejection.
 */
import { describe, expect, it } from 'vitest';
import { readExportFile } from '../../../../src/features/agents/import/client.ts';
import { startImportWorker } from '../../../../src/features/agents/import/worker-main.ts';
import { WORKER_REQUEST_GLOBALS } from '../../../../src/workers/harden.ts';
import { createFakeWorker, type FakeWorker } from '../../../../src/workers/rpc/rpc.test-helpers.ts';

const CLAUDE = JSON.stringify([{ uuid: 'c-1', name: 'Hello', chat_messages: [{ sender: 'human', text: 'Hi' }] }]);

describe('the import worker', () => {
  it('parses the file and is terminated after the answer', async () => {
    let worker: FakeWorker | undefined;
    const result = await readExportFile(new Blob([CLAUDE], { type: 'application/json' }), {
      spawn: () => {
        worker = createFakeWorker((scope) => {
          startImportWorker(scope);
        });
        return worker;
      },
    });
    expect(result).toMatchObject({ ok: true, source: 'claude', skippedCount: 0 });
    expect(worker?.terminated).toBe(true);
  });

  it('seals every request global at init and lists them in ready', async () => {
    const scope: Record<string, unknown> = { fetch: () => undefined, XMLHttpRequest: () => undefined };
    const worker = createFakeWorker((port) => {
      startImportWorker(Object.assign(port, scope));
    });
    const ready = new Promise<unknown>((resolve) => {
      worker.port.addEventListener('message', (event) => {
        resolve(event.data);
      });
    });
    worker.postMessage({ kind: 'hello', v: 1, init: null });
    const message = (await ready) as { readonly kind: string; readonly info: { readonly sealedGlobals: string[] } };
    expect(message.kind).toBe('ready');
    expect([...message.info.sealedGlobals].sort()).toEqual([...WORKER_REQUEST_GLOBALS].sort());
    expect(Reflect.get(worker.scope, 'fetch')).toBeUndefined();
  });

  it('reports a worker that fails as unreadable', async () => {
    const result = await readExportFile(new Blob([CLAUDE]), {
      spawn: () => {
        const worker = createFakeWorker(() => undefined);
        queueMicrotask(() => {
          worker.fireError();
        });
        return worker;
      },
    });
    expect(result).toEqual({ ok: false, reason: 'unreadable' });
  });

  it('passes the parse failure through (not JSON)', async () => {
    const result = await readExportFile(new Blob(['{ nope']), {
      spawn: () =>
        createFakeWorker((scope) => {
          startImportWorker(scope);
        }),
    });
    expect(result).toEqual({ ok: false, reason: 'not_json' });
  });
});
