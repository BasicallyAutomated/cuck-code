/**
 * The mock server's markdown documents: the current copy of each and every version it has had (a server keeps
 * them, so `getDocumentVersion` can answer an older one and `listDocumentVersions` list them, with who wrote each). Shared by the documents fragment (./documents.ts, which
 * seeds it and serves the documents endpoints) and the chat canvas's replies (./canvas.ts), which create and edit
 * documents as a reply streams. It holds no data of its own.
 */
import type { DocumentVersionSummary, Id, MarkdownDocument } from '../../contract/index.ts';

/** Who wrote a version, and (the assistant's) what its reply did. */
export type VersionOrigin = Omit<DocumentVersionSummary, 'version' | 'createdAt'>;

const BY_USER: VersionOrigin = { author: 'user' };

export class DocumentStore {
  readonly #current = new Map<Id, MarkdownDocument>();
  /** Every version each document has had here, oldest first (a seeded document starts at its seeded version). */
  readonly #versions = new Map<Id, { readonly document: MarkdownDocument; readonly origin: VersionOrigin }[]>();

  /**
   * Stores a new document, or a new version of one (the caller increments `version`), written by `origin` (the
   * person, unless an assistant's reply wrote it).
   */
  put(document: MarkdownDocument, origin: VersionOrigin = BY_USER): void {
    this.#current.set(document.id, document);
    const versions = this.#versions.get(document.id) ?? [];
    versions.push({ document, origin });
    this.#versions.set(document.id, versions);
  }

  get(documentId: Id): MarkdownDocument | undefined {
    return this.#current.get(documentId);
  }

  values(): IterableIterator<MarkdownDocument> {
    return this.#current.values();
  }

  delete(documentId: Id): void {
    this.#current.delete(documentId);
    this.#versions.delete(documentId);
  }

  /** The document as it was at `version`, if this server kept that version. */
  version(documentId: Id, version: number): MarkdownDocument | undefined {
    return this.#versions.get(documentId)?.find((entry) => entry.document.version === version)?.document;
  }

  /** Every version this server kept of the document, oldest first (empty when it has none). */
  history(documentId: Id): DocumentVersionSummary[] {
    return (this.#versions.get(documentId) ?? []).map(({ document, origin }) => ({
      version: document.version,
      createdAt: document.updatedAt,
      ...origin,
    }));
  }
}
