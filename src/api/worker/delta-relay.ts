/**
 * api.worker's end of the delta channel to markdown.worker. Backends post every stream delta through
 * `sink`; the relay forwards it to the current port and remembers, per open document, the text so far.
 *
 * The port is replaceable (`attach`): when markdown.worker dies, the port it held dies with it, and the
 * composition root hands api.worker the end of a fresh channel whose other end reaches the respawned
 * worker. The relay then RE-OPENS every active stream on the new port — `stream.open` with the full text
 * so far — and the stream's next `stream.append` simply continues (the receiver takes its first `seq`
 * after an open as the baseline). A stream that ended while no live port existed is not re-opened: its
 * `stream.end` went to the dead port, and the main thread ends it through the completed message instead.
 * Without any port (none given at init), deltas are dropped but still tracked, so a later `attach`
 * catches every live stream up.
 *
 * Environment-neutral (compiled for the worker and, through tests, the DOM typings): a port is just an
 * object that can post and close.
 */
import type { DeltaPortMessage } from '../../workers/markdown/protocol.ts';
import type { DeltaSink } from './backend.ts';

/** What the relay needs from a port (a MessagePort satisfies it). */
export interface DeltaPortLike {
  postMessage(message: DeltaPortMessage): void;
  close(): void;
}

export interface DeltaRelay {
  /** Hand this to the backend: every delta goes through it. */
  readonly sink: DeltaSink;
  /**
   * Makes `port` the delta port (closing the previous one) and re-opens every active stream on it with
   * its text so far.
   */
  attach(port: DeltaPortLike): void;
  /** Documents currently open (diagnostics and tests). */
  openDocs(): readonly string[];
}

export function createDeltaRelay(): DeltaRelay {
  let port: DeltaPortLike | undefined;
  /** docId → text so far (initial text plus every delta), for re-opening on a new port. */
  const open = new Map<string, string>();

  function sink(message: DeltaPortMessage): void {
    switch (message.type) {
      case 'stream.open':
        open.set(message.docId, message.initialText);
        break;
      case 'stream.append':
        open.set(message.docId, (open.get(message.docId) ?? '') + message.delta);
        break;
      case 'stream.end':
        open.delete(message.docId);
        break;
    }
    port?.postMessage(message);
  }

  return {
    sink,
    attach(next) {
      if (next === port) return;
      // Its other end died with markdown.worker (or never mattered): nothing more goes there.
      port?.close();
      port = next;
      for (const [docId, initialText] of open) next.postMessage({ type: 'stream.open', docId, initialText });
    },
    openDocs: () => [...open.keys()],
  };
}
