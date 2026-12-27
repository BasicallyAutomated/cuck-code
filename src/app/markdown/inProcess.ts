/**
 * In-process MarkdownClient: the same engine as markdown.worker, run on the calling thread — for unit
 * tests in jsdom and anything else without workers. Events are structured-cloned like postMessage would,
 * so the main-thread code paths (and their isolation from engine-side objects) are the real ones.
 *
 * The engine (and with it the whole parser stack) is imported LAZILY, on first use of this factory:
 * index.ts is part of the app's entry graph, and a static import would make the dev server load and
 * evaluate unified/micromark/lowlight on the UI thread at startup (production tree-shakes the unused
 * factory either way; scripts/check-thread-boundaries.ts verifies the build). `ready` resolves once the
 * engine is loaded; deltas accepted earlier are queued and replayed in order.
 */
import type { DeltaPortMessage, MarkdownStrings } from '../../workers/markdown/protocol.ts';
import type { MarkdownEngine } from '../../workers/markdown/engine.ts';
import { createClientCore, type ClientCore, type CoreHooks, type MarkdownBackend } from './core.ts';

export interface InProcessClientOptions {
  readonly strings: MarkdownStrings;
  readonly catalogHash: string;
  readonly cacheBudgetNodes?: number;
  /** Engine stream coalescing interval (default FLUSH_DELAY_MS). */
  readonly flushDelayMs?: number;
}

export interface InProcessClient extends ClientCore {
  acceptDelta(message: DeltaPortMessage): void;
  /** Publishes pending stream patches now (instead of at the next coalescing tick). */
  flush(): void;
}

interface InProcessBackend extends MarkdownBackend {
  acceptDelta(message: DeltaPortMessage): void;
  flush(): void;
}

function inProcessBackend(options: InProcessClientOptions, hooks: CoreHooks): InProcessBackend {
  let engine: MarkdownEngine | undefined;
  let disposed = false;
  const queued: DeltaPortMessage[] = [];
  const loading = import('../../workers/markdown/engine.ts').then(({ createMarkdownEngine }) => {
    const created = createMarkdownEngine({
      strings: options.strings,
      ...(options.flushDelayMs === undefined ? {} : { flushDelayMs: options.flushDelayMs }),
      events: {
        rendered: (event) => {
          hooks.rendered(structuredClone(event));
        },
        patch: (event) => {
          hooks.patch(structuredClone(event));
        },
        final: (event) => {
          hooks.final(structuredClone(event));
        },
      },
    });
    if (disposed) created.dispose();
    else {
      engine = created;
      for (const message of queued.splice(0)) created.acceptDelta(message);
    }
    return created;
  });
  // A failed load surfaces through `ready` and every render; nobody has to await it.
  loading.catch(() => undefined);

  return {
    ready: loading.then(() => undefined),
    render: async (items) => {
      await (await loading).renderMessages(items);
    },
    evict: (keys) => {
      // Before the engine exists nothing is cached.
      engine?.evict(keys);
    },
    stats: async () => (await loading).stats(),
    toEditorDoc: async (markdown) => structuredClone((await loading).toEditorDoc(markdown)),
    renderHtml: async (markdown, document) => (await loading).renderHtml(markdown, document),
    acceptDelta(message) {
      if (engine) engine.acceptDelta(message);
      else if (!disposed) queued.push(message);
    },
    flush() {
      engine?.flush();
    },
    dispose: () => {
      disposed = true;
      queued.length = 0;
      engine?.dispose();
    },
  };
}

export function createInProcessClient(options: InProcessClientOptions): InProcessClient {
  let backend: InProcessBackend | undefined;
  const core = createClientCore(
    {
      catalogHash: options.catalogHash,
      ...(options.cacheBudgetNodes === undefined ? {} : { cacheBudgetNodes: options.cacheBudgetNodes }),
    },
    (hooks) => {
      backend = inProcessBackend(options, hooks);
      return backend;
    },
  );
  return {
    ...core,
    acceptDelta(message) {
      backend?.acceptDelta(message);
    },
    flush() {
      backend?.flush();
    },
  };
}
