/**
 * A reply's words (a coding reply's, and a Chat tab reply's since 2026-12-02), each stretch streamed into a render
 * document of its own (2026-11-29, the owner).
 * The reply's words come as deltas, and since the stretches are placed among its parts (src/api/contract/stream.ts:
 * a `text` part where a stretch begins, every delta the newest text part's), each stretch's deltas go to
 * `textDocKey(docId, index)`, so the page draws each where it was said, between the reply's reasoning, calls and
 * cards, with the same streaming render as before (one document per stretch instead of one per reply).
 *
 * A text part sent again at the open stretch's index (its whole text, once something followed it) ends that stretch's
 * document; the reply's end ends the one still open. A reply that names no text part (an older server, a chat reply
 * from before its parts placed its words) streams into its own document (`docId`), as before.
 */
import type { MessagePart, MessageStatus } from '../contract/index.ts';
import { textDocKey } from '../../workers/markdown/protocol.ts';
import type { DeltaSink } from './backend.ts';

export class ReplyTextDocs {
  readonly #docId: string;
  readonly #sink: DeltaSink;
  /** The stretch the deltas go to now: its part's index, its document, its text so far. */
  #open: { readonly index: number; readonly docId: string; text: string } | null = null;
  /** Stretches already ended (a part of theirs sent again changes no document). */
  readonly #ended = new Set<number>();

  constructor(docId: string, sink: DeltaSink) {
    this.#docId = docId;
    this.#sink = sink;
  }

  /** Whether any stretch had a document of its own (the reply's own document then holds none of its words). */
  get used(): boolean {
    return this.#open !== null || this.#ended.size > 0;
  }

  /** A part of the reply arrived (at `index`): a text part starts a stretch, or (sent again) ends the open one. */
  part(index: number, part: MessagePart): void {
    if (part.type !== 'text' || this.#ended.has(index)) return;
    const open = this.#open;
    if (open?.index === index) {
      this.#end('complete', part.text);
      return;
    }
    if (open !== null) this.#end('complete', open.text);
    const docId = textDocKey(this.#docId, index);
    this.#open = { index, docId, text: part.text };
    this.#sink({ type: 'stream.open', docId, initialText: part.text });
  }

  /** A delta of the reply's words: the open stretch's, else (no stretch began) the reply's own document's. */
  append(seq: number, delta: string): void {
    const open = this.#open;
    if (open === null) {
      this.#sink({ type: 'stream.append', docId: this.#docId, seq, delta });
      return;
    }
    open.text += delta;
    this.#sink({ type: 'stream.append', docId: open.docId, seq, delta });
  }

  /** The reply ended: the open stretch's document ends with its final text (from the terminal parts, when given). */
  end(status: MessageStatus, parts?: readonly MessagePart[]): void {
    const open = this.#open;
    if (open === null) return;
    const final = parts?.[open.index];
    this.#end(status, final?.type === 'text' ? final.text : open.text);
  }

  #end(status: MessageStatus, content: string): void {
    const open = this.#open;
    if (open === null) return;
    this.#open = null;
    this.#ended.add(open.index);
    this.#sink({ type: 'stream.end', docId: open.docId, status, content });
  }
}
