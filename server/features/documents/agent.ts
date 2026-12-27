/**
 * The documents' agent side (issue engine-documents-assistants): what a chat's turn reads of the document open beside
 * it (the canvas: `SendCodeMessageRequest.context.documentId`, ../sessions/send-attachments.ts › `withOpenDocument`).
 * The turn reads the document itself, its title, version and text, so "make it shorter" has the text to shorten; a
 * document that is not the person's (or no longer exists) reads as gone, never as someone else's. A reply writes a
 * canvas document with `write_document` (./tools.ts › `writeAsAssistant`): a new one, or a new version of the open one.
 */
import { randomUUID } from 'node:crypto';
import type { MarkdownDocument, MessagePart } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { transaction } from '../../core/db/tenancy.ts';
import { HttpError, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { derived, documentOr404, documentsDb, documentView, keepVersion } from './repo.ts';

/** The tool a reply writes a canvas document with (./tools.ts). */
export const WRITE_DOCUMENT = 'write_document';

/** The most characters of a document's text a turn reads (the rest is said to be cut). */
export const OPEN_DOCUMENT_MAX_CHARS = 60_000;

/** The owner's document, or null (anyone else's, a gone one, or a build without the module). */
export async function ownDocument(
  services: AppServices,
  ownerId: string,
  documentId: string,
): Promise<MarkdownDocument | null> {
  if (!moduleRuns(services, 'documents')) return null;
  try {
    return documentView(await documentOr404(documentsDb(services.db), ownerId, documentId));
  } catch (error) {
    if (error instanceof HttpError && error.code === 'not_found') return null;
    throw error;
  }
}

/** What the turn reads after the person's words about the open document (`null`: it is gone or not theirs). */
export function openDocumentText(document: MarkdownDocument | null): string {
  if (document === null) return '\n(That document no longer exists or is not the person’s: say so if they mean it.)';
  const title = document.title === '' ? '(untitled)' : document.title;
  if (document.kind === 'sheet') return `\nTitle: ${title} (version ${String(document.version)}), a spreadsheet.`;
  const cut = document.body.length > OPEN_DOCUMENT_MAX_CHARS;
  const body = cut ? document.body.slice(0, OPEN_DOCUMENT_MAX_CHARS) : document.body;
  return (
    `\nTitle: ${title} (version ${String(document.version)}). Its text (markdown) between the markers:\n` +
    `<<<document\n${body}\ndocument>>>${cut ? `\n(Cut at ${String(OPEN_DOCUMENT_MAX_CHARS)} characters.)` : ''}\n` +
    `To change it, call ${WRITE_DOCUMENT} with its documentId and the whole new text.`
  );
}

/** Reads the open document for `principal`'s turn: the lines `withOpenDocument` adds after the reference. */
export const openDocumentReader =
  (services: AppServices, principal: Principal) =>
  async (documentId: string): Promise<string> =>
    openDocumentText(await ownDocument(services, principal.userId, documentId));

/** What a reply's write of a canvas document asks for (`write_document`). */
export interface AssistantWrite {
  /** The document to change (a new version); absent: a new document. */
  readonly documentId?: string | undefined;
  /** A new document's title, or a changed one's new title (absent: kept). */
  readonly title?: string | undefined;
  /** The whole new markdown text. */
  readonly body: string;
  /** What the reply did, one line ("Shortened to the three decisions"). */
  readonly summary: string;
}

/** The reply's `document` part (the canvas's card): the document and the version the reply wrote. */
export type WrittenDocument = Extract<MessagePart, { readonly type: 'document' }>;

const part = (
  documentId: string,
  action: WrittenDocument['action'],
  title: string,
  version: number,
  summary: string,
): WrittenDocument => ({ type: 'document', documentId, action, title, version, summary });

/**
 * Writes `write` as the assistant's version of the owner's document (a new one when it names none): kept with who wrote
 * it and what, like the mock's canvas replies (src/api/worker/mock/canvas.ts). A document that is not the owner's
 * answers `not_found`; a spreadsheet is refused (its cells are not text).
 */
export async function writeAsAssistant(
  services: AppServices,
  owner: { readonly userId: string; readonly orgId: string },
  write: AssistantWrite,
): Promise<WrittenDocument> {
  const now = services.now();
  return transaction(documentsDb(services.db), async (db) => {
    if (write.documentId === undefined) {
      const row = {
        id: randomUUID(),
        owner_id: owner.userId,
        kind: 'markdown' as const,
        title: write.title ?? '',
        body: write.body,
        version: 1,
        created_at: now,
        updated_at: now,
      };
      await db
        .insertInto('documents')
        .values({ ...row, org_id: owner.orgId, sheet: null, ...derived('markdown', row.title, row.body, null) })
        .execute();
      await keepVersion(db, { ...row, sheet: null }, now, {
        author: 'assistant',
        action: 'created',
        summary: write.summary,
      });
      return part(row.id, 'created', row.title, 1, write.summary);
    }
    const current = await documentOr404(db, owner.userId, write.documentId);
    if (current.kind === 'sheet')
      throw validation('That document is a spreadsheet: its cells are not written as text.');
    const title = write.title ?? current.title;
    const version = current.version + 1;
    await db
      .updateTable('documents')
      .set({ title, body: write.body, ...derived('markdown', title, write.body, null), version, updated_at: now })
      .where('id', '=', current.id)
      .execute();
    await keepVersion(db, { ...current, title, body: write.body, sheet: null, version }, now, {
      author: 'assistant',
      action: 'edited',
      summary: write.summary,
    });
    return part(current.id, 'edited', title, version, write.summary);
  });
}
