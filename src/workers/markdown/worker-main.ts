/**
 * markdown.worker wiring: the RPC server (MarkdownSchema), the delta port from api.worker, and hardening.
 * Kept out of the entry file so unit tests can run the real server over a fake port.
 *
 * Hardening (src/workers/harden.ts, shared with api.worker): the worker parses untrusted text and needs no
 * I/O, so every global that can issue a request (WORKER_REQUEST_GLOBALS, `fetch` included) is sealed at
 * init, before the `ready` handshake, whose payload lists the names verifiably sealed (`sealedGlobals`).
 * That NARROWS the attack surface of the parser dependencies; it is not a network boundary (`import()` is
 * syntax, not a global: harden.ts says what the boundary is).
 */
import { createRpcServer, type RpcServer } from '../rpc/server.ts';
import type { RpcLogger } from '../rpc/client.ts';
import type { RpcPort } from '../rpc/protocol.ts';
import { parseDeltaMessage } from './delta.ts';
import { sealGlobals, WORKER_REQUEST_GLOBALS } from '../harden.ts';
import { createMarkdownEngine, type MarkdownEngine } from './engine.ts';
import type { MarkdownInit, MarkdownSchema } from './protocol.ts';

function isInit(value: unknown): value is MarkdownInit {
  if (typeof value !== 'object' || value === null) return false;
  const { strings, catalogHash } = value as Readonly<Record<string, unknown>>;
  if (typeof catalogHash !== 'string' || typeof strings !== 'object' || strings === null) return false;
  const { footnoteLabel, footnoteBackLabel } = strings as Readonly<Record<string, unknown>>;
  return typeof footnoteLabel === 'string' && typeof footnoteBackLabel === 'string';
}

export interface MarkdownWorkerOptions {
  readonly log?: RpcLogger;
  /** Test hook: the engine factory (default: the real one). */
  readonly createEngine?: typeof createMarkdownEngine;
}

export function startMarkdownWorker(scope: RpcPort, options: MarkdownWorkerOptions = {}): RpcServer<MarkdownSchema> {
  const createEngine = options.createEngine ?? createMarkdownEngine;
  let engine: MarkdownEngine | undefined;

  const requireEngine = (): MarkdownEngine => {
    if (!engine) throw new Error('markdown worker: not initialised');
    return engine;
  };

  function attach(port: MessagePort): void {
    port.addEventListener('message', (event: MessageEvent) => {
      const message = parseDeltaMessage(event.data);
      if (message) engine?.acceptDelta(message);
      else options.log?.('dropped malformed delta message');
    });
    port.start();
  }

  const server = createRpcServer<MarkdownSchema>(scope, {
    name: 'markdown-worker',
    ...(options.log ? { log: options.log } : {}),
    onInit: (init) => {
      if (!isInit(init)) throw new Error('markdown worker: malformed init');
      const sealedGlobals = sealGlobals(scope, WORKER_REQUEST_GLOBALS);
      engine = createEngine({
        strings: init.strings,
        events: {
          rendered: (event) => {
            server.emit('rendered', event);
          },
          patch: (event) => {
            server.emit('stream.patch', event);
          },
          final: (event) => {
            server.emit('stream.final', event);
          },
        },
      });
      if (init.deltaPort) attach(init.deltaPort);
      return { ...engine.ready(), sealedGlobals };
    },
    handlers: {
      renderMessages: (params, ctx) => requireEngine().renderMessages(params.items, ctx),
      evict: (params) => {
        requireEngine().evict(params.keys);
        return null;
      },
      stats: () => requireEngine().stats(),
      toEditorDoc: (params) => requireEngine().toEditorDoc(params.markdown),
      renderHtml: (params) => ({ html: requireEngine().renderHtml(params.markdown, params.document) }),
      attachDeltaPort: (params) => {
        attach(params.port);
        return null;
      },
    },
  });
  return server;
}
