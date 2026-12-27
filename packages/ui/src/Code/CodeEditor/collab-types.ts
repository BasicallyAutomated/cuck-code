/**
 * What the Code tab hands a CodeEditor to edit one file with other people (A4g.10): the editor attaches a binding
 * (./collab.ts) to its view; the binding speaks to the copy through `CollabApi` and tells whoever renders around the
 * editor (the people, the claims, the checks) through `CollabSnapshot`. Positions are characters of the copy's text.
 */
import type { EditorView } from '@codemirror/view';
import type { CollabEdit, CollabOp, CollabSend } from './collab-engine.ts';

export type { CollabEdit, CollabOp, CollabSend };

/** A person on the file (not the viewer): the cursor is where they are in the copy's current text. */
export interface CollabPerson {
  readonly id: string;
  readonly name: string;
  /** Which of the six cursor colours (`--cc-color-chart-<slot + 1>`). */
  readonly slot: number;
  readonly cursor: { readonly anchor: number; readonly head: number } | null;
}

/** A region an agent holds: nobody else's typing lands inside it. */
export interface CollabClaim {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  /** Who holds it and what it is for, for a hover title. */
  readonly label: string;
}

export interface CollabAnswer<Extra = unknown> {
  readonly revision: number;
  /** The whole text, when the browser must start over from it. */
  readonly text: string | null;
  /** Every op after the revision asked for, oldest first (our own included). */
  readonly ops: readonly CollabOp[];
  /** The viewer's id: the `author` of their ops. */
  readonly you: string;
  readonly people: readonly CollabPerson[];
  readonly claims: readonly CollabClaim[];
  /** Whatever else the answer carries (checks, agents, the written revision) for the caller to render. */
  readonly extra: Extra;
}

export interface CollabSyncRequest {
  readonly since: number | null;
  readonly cursor: { readonly revision: number; readonly anchor: number; readonly head: number } | null;
}

export interface CollabApi<Extra = unknown> {
  sync(request: CollabSyncRequest, signal: AbortSignal): Promise<CollabAnswer<Extra>>;
  /** Sends edits; rejects when the copy refuses them (an agent's claim, a stale revision): `reason` says why. */
  edit(send: CollabSend): Promise<void>;
  /** Tells the copy the viewer left (best effort). */
  leave?(): void;
}

export type CollabStatus = 'connecting' | 'live' | 'offline';

export interface CollabSnapshot<Extra = unknown> {
  readonly status: CollabStatus;
  readonly answer: CollabAnswer<Extra> | null;
  /** A change of the viewer's the copy refused (or they tried inside a claim), until the next accepted one. */
  readonly refused: string | null;
  /** Typed here and not in the copy yet. */
  readonly unsent: boolean;
}

/** The prop `CodeEditor` takes: it attaches on mount and detaches on unmount. */
export interface CodeEditorCollab {
  attach(view: EditorView): () => void;
}
