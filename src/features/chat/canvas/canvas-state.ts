/**
 * The chat canvas's pure state: the `?canvas=` URL parameter, the document parts replies carry, the assistant's
 * versions of a document (the steps the canvas offers), the document in context for a send, and the remembered
 * width of the canvas beside the conversation. No React, no requests: unit-tested on their own.
 */
import { STORAGE_KEYS } from '../../../../config/storage-keys.ts';
import type { DocumentVersionSummary, Id, Message, MessagePart } from '../../../api/contract/index.ts';
import { CANVAS_APP_PARAM, CANVAS_PARAM } from '../../../app/route-paths.ts';
import { readVersioned, writeVersioned, type SafeStorage } from '../../../lib/storage.ts';

export type DocumentPart = Extract<MessagePart, { readonly type: 'document' }>;
/** An app a reply made or changed (capability `apps.inChat`). */
export type AppPart = Extract<MessagePart, { readonly type: 'app' }>;

// ── queries ───────────────────────────────────────────────────────────────────────────────────────

/** The canvas's queries (under chat's root key). */
export const canvasKeys = {
  document: (documentId: Id) => ['chat', 'canvas', 'document', documentId] as const,
  version: (documentId: Id, version: number) => ['chat', 'canvas', 'version', documentId, version] as const,
  versions: (documentId: Id) => ['chat', 'canvas', 'versions', documentId] as const,
};

// ── the URL ─────────────────────────────────────────────────────────────────────────────────────

/** The document open in the canvas (`?canvas=<id>`), or null. An empty value counts as none. */
export function readCanvasParam(search: string): Id | null {
  const value = new URLSearchParams(search).get(CANVAS_PARAM);
  return value === null || value.trim() === '' ? null : value;
}

/**
 * `search` with the canvas set to `documentId` (or removed for null); the other parameters stay as they were, except
 * an app open beside the conversation, which a document replaces (one panel at a time).
 */
export function withCanvasParam(search: string, documentId: Id | null): string {
  const params = new URLSearchParams(search);
  if (documentId === null) params.delete(CANVAS_PARAM);
  else {
    params.set(CANVAS_PARAM, documentId);
    params.delete(CANVAS_APP_PARAM);
  }
  const query = params.toString();
  return query === '' ? '' : `?${query}`;
}

/** The app open beside the conversation (`?canvasApp=<id>`), or null. An empty value counts as none. */
export function readCanvasAppParam(search: string): Id | null {
  const value = new URLSearchParams(search).get(CANVAS_APP_PARAM);
  return value === null || value.trim() === '' ? null : value;
}

/** `search` with the open app set to `appId` (replacing an open document), or removed for null. */
export function withCanvasAppParam(search: string, appId: Id | null): string {
  const params = new URLSearchParams(search);
  if (appId === null) params.delete(CANVAS_APP_PARAM);
  else {
    params.set(CANVAS_APP_PARAM, appId);
    params.delete(CANVAS_PARAM);
  }
  const query = params.toString();
  return query === '' ? '' : `?${query}`;
}

/** The app parts of a message, in order. */
export function appPartsOf(parts: readonly MessagePart[] | undefined): AppPart[] {
  return (parts ?? []).filter((part): part is AppPart => part.type === 'app');
}

// ── document parts and versions ─────────────────────────────────────────────────────────────────

/** The document parts of a message, in order. */
export function documentPartsOf(parts: readonly MessagePart[] | undefined): DocumentPart[] {
  return (parts ?? []).filter((part): part is DocumentPart => part.type === 'document');
}

/** One version of a document the assistant wrote: a step of the canvas's version navigator. */
export interface CanvasStep {
  readonly version: number;
  readonly action: DocumentPart['action'];
  readonly summary: string;
}

/**
 * The versions of `documentId` the conversation's replies wrote, oldest first, one per version (a reply that
 * repeats a version adds nothing).
 */
export function collectSteps(messages: Iterable<Message>, documentId: Id): CanvasStep[] {
  const byVersion = new Map<number, CanvasStep>();
  for (const message of messages) {
    if (message.role !== 'assistant') continue;
    for (const part of documentPartsOf(message.parts)) {
      if (part.documentId !== documentId || byVersion.has(part.version)) continue;
      byVersion.set(part.version, { version: part.version, action: part.action, summary: part.summary });
    }
  }
  return [...byVersion.values()].sort((a, b) => a.version - b.version);
}

/**
 * The steps of the canvas: the assistant's versions the server lists (`listDocumentVersions`, however far back the
 * reply that wrote them is) together with those the loaded replies carry (a reply that just wrote one shows it
 * before the list is fetched again), one per version, oldest first. The person's own saves are not steps.
 */
export function mergeSteps(
  listed: readonly DocumentVersionSummary[] | undefined,
  fromReplies: readonly CanvasStep[],
): CanvasStep[] {
  const byVersion = new Map<number, CanvasStep>();
  for (const entry of listed ?? []) {
    if (entry.author !== 'assistant') continue;
    byVersion.set(entry.version, {
      version: entry.version,
      action: entry.action ?? (entry.version === 1 ? 'created' : 'edited'),
      summary: entry.summary ?? '',
    });
  }
  for (const step of fromReplies) if (!byVersion.has(step.version)) byVersion.set(step.version, step);
  return [...byVersion.values()].sort((a, b) => a.version - b.version);
}

/** The newest document a reply in `messages` (chronological) wrote, if any. */
export function newestDocumentPart(messages: readonly Message[]): DocumentPart | null {
  for (let at = messages.length - 1; at >= 0; at -= 1) {
    const message = messages[at];
    if (message?.role !== 'assistant') continue;
    const part = documentPartsOf(message.parts).at(-1);
    if (part !== undefined) return part;
  }
  return null;
}

/**
 * The document a send puts in context (`SendMessageRequest.documentId`): the one open in the canvas, else the
 * newest one this conversation's replies wrote, else none.
 */
export function documentInContext(open: Id | null, messages: readonly Message[]): Id | null {
  return open ?? newestDocumentPart(messages)?.documentId ?? null;
}

// ── download ────────────────────────────────────────────────────────────────────────────────────

const FALLBACK_FILE = 'document';
const MAX_FILE_STEM = 60;

/** A file name for the document's markdown: its title in lowercase words joined by hyphens, then `.md`. */
export function markdownFileName(title: string): string {
  const stem = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_FILE_STEM)
    .replace(/-+$/, '');
  return `${stem === '' ? FALLBACK_FILE : stem}.md`;
}

// ── the remembered width ────────────────────────────────────────────────────────────────────────

/** The conversation's share of the width (percent) while the canvas is open beside it, when none is saved. */
export const DEFAULT_CONVERSATION_SIZE = 50;
const SIZE_VERSION = 1;
const MIN_SIZE = 10;
const MAX_SIZE = 90;

const isSize = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= MIN_SIZE && value <= MAX_SIZE;

/** The saved split (the conversation's share, in percent); the default when none is saved or storage fails. */
export function readConversationSize(storage?: SafeStorage): number {
  return readVersioned(STORAGE_KEYS.chatCanvas, {
    version: SIZE_VERSION,
    validate: isSize,
    fallback: DEFAULT_CONVERSATION_SIZE,
    ...(storage === undefined ? {} : { storage }),
  });
}

/** Saves the split; a refused write (quota, blocked storage) is ignored: the size is only a convenience. */
export function writeConversationSize(size: number, storage?: SafeStorage): void {
  if (!isSize(size)) return;
  writeVersioned(STORAGE_KEYS.chatCanvas, SIZE_VERSION, size, storage);
}
