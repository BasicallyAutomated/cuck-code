/**
 * markdown.worker for real (a module worker in a real engine): handshake, renderMessages through the
 * client (including ~100 KB tables and lists, which must never trip the per-message watchdog), and a
 * stream fed through a MessageChannel delta port exactly as api.worker feeds it — checking that patches
 * stay bounded (only newly promoted blocks + the tail, never what was already sent), that deltas are
 * coalesced, and that the streamed result equals a one-shot render.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMarkdownClient, type MarkdownClient } from '../../../src/app/markdown/index.ts';
import { WORKER_REQUEST_GLOBALS } from '../../../src/workers/harden.ts';
import { idPrefixFor, renderDocumentSync } from '../../../src/workers/markdown/blocks.ts';
import { createPipeline } from '../../../src/workers/markdown/pipeline.ts';
import type {
  DeltaPortMessage,
  HastBlock,
  MarkdownSchema,
  MarkdownStrings,
  RenderedMessageEvent,
  StreamFinalEvent,
  StreamPatchEvent,
} from '../../../src/workers/markdown/protocol.ts';
import { createManagedWorker, type ManagedWorker, type WorkerLike } from '../../../src/workers/rpc/managed.ts';

const STRINGS: MarkdownStrings = { footnoteLabel: 'Footnotes', footnoteBackLabel: 'Back to reference {n}' };

function spawnMarkdown(): WorkerLike {
  return new Worker(new URL('../../../src/workers/markdown/markdown.worker.ts', import.meta.url), {
    type: 'module',
    name: 'markdown',
  });
}

const disposers: (() => void)[] = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});

function nodes(block: HastBlock | null): number {
  if (!block) return 0;
  let count = 0;
  const stack: unknown[] = [block.hast];
  while (stack.length > 0) {
    const node = stack.pop() as { readonly children?: unknown[] } | undefined;
    if (!node) break;
    count++;
    if (Array.isArray(node.children)) stack.push(...node.children);
  }
  return count;
}

function textOf(node: unknown): string {
  const current = node as { readonly type?: unknown; readonly value?: unknown; readonly children?: unknown };
  if (current.type === 'text' && typeof current.value === 'string') return current.value;
  return Array.isArray(current.children) ? current.children.map(textOf).join('') : '';
}

const code = Array.from(
  { length: 200 },
  (_, i) => `const value${String(i)} = compute(${String(i)}); // step ${String(i)}`,
).join('\n');
const list = Array.from(
  { length: 120 },
  (_, i) => `- item ${String(i)} with **bold** words and a [link](https://example.com/${String(i)})`,
).join('\n');
const DOCUMENT = `# Streaming test\n\nIntro paragraph with a note[^1].\n\n\`\`\`ts\n${code}\n\`\`\`\n\n${list}\n\nClosing paragraph.\n\n[^1]: The note.\n`;

describe('markdown.worker (real worker)', () => {
  it('handshakes and renders finished messages through the client', async () => {
    const channel = new MessageChannel();
    const client: MarkdownClient = createMarkdownClient({
      strings: STRINGS,
      catalogHash: 'browser',
      deltaPort: channel.port2,
    });
    disposers.push(() => {
      client.dispose();
      channel.port1.close();
    });
    await client.ready;
    await client.renderMessages([
      { key: 'a', content: '## Hello\n\nSome `code` and **bold**.\n\n```js\nconst a = 1;\n```', conversationId: 'c' },
    ]);
    const message = client.store.get('a');
    expect(message?.status).toBe('ready');
    expect(message?.blocks.length).toBe(3);
    expect(client.stats().parseRequests).toBe(1);
    // A repeat is a render-cache hit: nothing reaches the worker.
    await client.renderMessages([
      { key: 'a', content: '## Hello\n\nSome `code` and **bold**.\n\n```js\nconst a = 1;\n```', conversationId: 'c' },
    ]);
    expect(client.stats().parseRequests).toBe(1);
  });

  it('renders ~100 KB tables and lists without tripping the watchdog (no crash, no isolation retry)', async () => {
    const channel = new MessageChannel();
    const client = createMarkdownClient({ strings: STRINGS, catalogHash: 'browser', deltaPort: channel.port2 });
    disposers.push(() => {
      client.dispose();
      channel.port1.close();
    });
    await client.ready;
    const words = (i: number) => `item ${String(i)} with **bold** words and a [link](https://x.example/${String(i)})`;
    const documents = {
      table: [
        '| a | b | c |',
        '| - | :-: | -: |',
        ...Array.from({ length: 2000 }, (_, i) => `| row ${String(i)} | some **cell** text | ${words(i)} |`),
      ].join('\n'),
      tight: Array.from({ length: 1800 }, (_, i) => `- ${words(i)}`).join('\n'),
      loose: Array.from({ length: 1800 }, (_, i) => `- ${words(i)}`).join('\n\n'),
    };
    for (const content of Object.values(documents)) expect(content.length).toBeGreaterThan(95_000);
    await client.renderMessages(
      Object.entries(documents).map(([key, content]) => ({ key, content, conversationId: 'c' })),
    );
    for (const key of Object.keys(documents)) expect(client.store.get(key)?.status, key).toBe('ready');
    // A timeout would have crashed the worker and re-sent the items one by one.
    expect(client.stats().parseRequests).toBe(3);
  }, 60_000);

  it('streams through the delta port into the store', async () => {
    const channel = new MessageChannel();
    const client = createMarkdownClient({ strings: STRINGS, catalogHash: 'browser', deltaPort: channel.port2 });
    disposers.push(() => {
      client.dispose();
      channel.port1.close();
    });
    await client.ready;
    client.openStream('doc', 'c');
    const publishes = vi.fn();
    client.store.onStreamPublish(publishes);
    const post = (message: DeltaPortMessage) => {
      channel.port1.postMessage(message);
    };
    post({ type: 'stream.open', docId: 'doc', initialText: '' });
    let seq = 0;
    for (let at = 0; at < DOCUMENT.length; at += 40)
      post({ type: 'stream.append', docId: 'doc', seq: ++seq, delta: DOCUMENT.slice(at, at + 40) });
    post({ type: 'stream.end', docId: 'doc', status: 'complete', content: DOCUMENT });
    await vi.waitFor(() => {
      expect(client.store.get('doc')?.streaming).toBe(false);
    }, 10_000);
    const message = client.store.get('doc');
    expect(message?.status).toBe('ready');
    expect(message?.plainText).toBe(DOCUMENT);
    const oneShot = renderDocumentSync(createPipeline(STRINGS), DOCUMENT, idPrefixFor('doc')).blocks;
    expect(message?.blocks.map((block) => block.ordinal)).toEqual(oneShot.map((block) => block.ordinal));
    // Coalesced: far fewer publishes than deltas.
    expect(publishes.mock.calls.length).toBeLessThan(seq);
  });

  it('sends each stable block once and keeps patches bounded by the tail plus new blocks', async () => {
    const managed: ManagedWorker<MarkdownSchema> = createManagedWorker<MarkdownSchema>({
      name: 'markdown-test',
      spawn: spawnMarkdown,
      init: () => ({ init: { strings: STRINGS, catalogHash: 'browser' } }),
      handshakeTimeoutMs: 15_000,
      log: () => undefined,
    });
    const channel = new MessageChannel();
    disposers.push(() => {
      managed.dispose();
      channel.port1.close();
    });
    const patches: StreamPatchEvent[] = [];
    const finals: StreamFinalEvent[] = [];
    managed.on('stream.patch', (event) => patches.push(event));
    managed.on('stream.final', (event) => finals.push(event));
    await managed.ready;
    await managed.call('attachDeltaPort', { port: channel.port2 }, { transfer: [channel.port2] });

    const post = (message: DeltaPortMessage) => {
      channel.port1.postMessage(message);
    };
    post({ type: 'stream.open', docId: 'doc', initialText: '' });
    let seq = 0;
    for (let at = 0; at < DOCUMENT.length; at += 24) {
      post({ type: 'stream.append', docId: 'doc', seq: ++seq, delta: DOCUMENT.slice(at, at + 24) });
      // Pace like a model (several deltas per frame) so the worker publishes as the text grows. For the first few
      // batches, until it has, wait for its patch: a loaded engine runs the worker's coalescing timer late, and the
      // whole stream could arrive before it published more than a few times (WebKit on ci-a: 4).
      if (seq % 8 === 0) {
        const before = patches.length;
        await new Promise((resolve) => setTimeout(resolve, 4));
        if (before <= 6) {
          const deadline = performance.now() + 2_000;
          while (patches.length === before && performance.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 4));
          }
        }
      }
    }
    post({ type: 'stream.end', docId: 'doc', status: 'complete', content: DOCUMENT });
    await vi.waitFor(() => {
      expect(finals).toHaveLength(1);
    }, 15_000);

    expect(patches.length).toBeGreaterThan(5);
    expect(patches.length).toBeLessThan(seq);
    const sent = new Set<string>();
    const stable = new Map<number, HastBlock>();
    let tail: HastBlock | null = null;
    let section: HastBlock | null = null;
    let largestTail = 0;
    let largestPromoted = 0;
    let text = '';
    patches.forEach((patch, index) => {
      expect(patch.rev).toBe(index + 1);
      let promotedNodes = 0;
      for (const block of patch.promoted) {
        const id = `${String(block.ordinal)}:${block.hash}`;
        expect(sent.has(id), `${id} sent twice`).toBe(false);
        sent.add(id);
        stable.set(block.ordinal, block);
        promotedNodes += nodes(block);
      }
      tail = patch.tail;
      if (patch.section !== undefined) section = patch.section;
      largestTail = Math.max(largestTail, nodes(patch.tail));
      largestPromoted = Math.max(largestPromoted, promotedNodes);
      text += patch.textDelta;
    });
    expect(text).toBe(DOCUMENT);
    // Bounded: the 200-line fence streams as ≤ 32-line chunks, so no patch carries the whole fence or
    // re-sends earlier blocks (the fence alone is several thousand nodes once highlighted).
    const fenceTotal = [...stable.values()]
      .filter((block) => block.hast.data?.markdownGroup?.kind === 'code')
      .reduce((sum, block) => sum + nodes(block), 0);
    expect(largestTail).toBeLessThan(fenceTotal / 2);

    const final = finals[0];
    if (!final) throw new Error('no final');
    for (const last of [tail as HastBlock | null, section as HastBlock | null])
      if (last) stable.set(last.ordinal, last);
    for (const block of final.changed) stable.set(block.ordinal, block);
    const streamed = Array.from({ length: final.blockCount }, (_, ordinal) => stable.get(ordinal));
    const oneShot = renderDocumentSync(createPipeline(STRINGS), DOCUMENT, idPrefixFor('doc')).blocks;
    expect(streamed.map((block) => block?.hash)).toEqual(oneShot.map((block) => block.hash));
    expect(streamed.map((block) => block?.hast)).toEqual(oneShot.map((block) => block.hast));
    // The re-emissions at close (highlighting) and late references are the only resends.
    expect(final.changed.length).toBeLessThanOrEqual(3);
    expect(largestPromoted).toBeGreaterThan(0);
  });

  it('hardening leaves no request-capable global and no nested worker', async () => {
    interface Report {
      readonly sealed: readonly string[];
      readonly seen: Record<string, string>;
      readonly nested: string;
    }
    const worker = new Worker(new URL('./hardened-scope.worker.ts', import.meta.url), { type: 'module' });
    disposers.push(() => {
      worker.terminate();
    });
    const report = await new Promise<Report>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<Report>) => {
        resolve(event.data);
      };
      worker.onerror = (event) => {
        reject(new Error(event.message));
      };
      worker.postMessage(null);
    });
    // What the seal claims is what identifier lookups see: every name, fetch included.
    expect([...report.sealed].sort()).toEqual([...WORKER_REQUEST_GLOBALS].sort());
    for (const name of WORKER_REQUEST_GLOBALS) expect(report.seen[name], name).toBe('undefined');
    expect(report.nested).toBe('blocked');
  });

  it('the real worker reports every request-capable global sealed in its ready payload', async () => {
    const managed: ManagedWorker<MarkdownSchema> = createManagedWorker<MarkdownSchema>({
      name: 'markdown-sealed',
      spawn: spawnMarkdown,
      init: () => ({ init: { strings: STRINGS, catalogHash: 'browser' } }),
      handshakeTimeoutMs: 15_000,
      log: () => undefined,
    });
    disposers.push(() => {
      managed.dispose();
    });
    const ready = await managed.ready;
    expect([...(ready.sealedGlobals ?? [])].sort()).toEqual([...WORKER_REQUEST_GLOBALS].sort());
  });

  // The worker must decode every named reference (~2,100 names). micromark's decoder has a DOM build
  // (`document.createElement`), which a worker cannot run; vite.config.ts maps it to the plain build.
  it('decodes named character references outside the common set in the real worker', async () => {
    const managed: ManagedWorker<MarkdownSchema> = createManagedWorker<MarkdownSchema>({
      name: 'markdown-entities',
      spawn: spawnMarkdown,
      init: () => ({ init: { strings: STRINGS, catalogHash: 'browser' } }),
      handshakeTimeoutMs: 15_000,
      log: () => undefined,
    });
    disposers.push(() => {
      managed.dispose();
    });
    const rendered: RenderedMessageEvent[] = [];
    managed.on('rendered', (event) => rendered.push(event));
    await managed.ready;
    await managed.call('renderMessages', {
      items: [{ key: 'e', content: 'caf&eacute; &Auml; &alpha; &copy; &hellip; &zwj;x &NotNestedGreaterGreater;' }],
    });
    const text = (rendered[0]?.blocks ?? []).map((block) => textOf(block.hast)).join('');
    expect(text).toBe('café Ä α © … \u200Dx \u2AA2\u0338');
  });
});
