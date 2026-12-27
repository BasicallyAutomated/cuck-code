/**
 * The documents' tables (./migrations), their contract views, and the derived columns and checks every write shares. A
 * document is its owner's: every read names the owner (`documentOr404`), so anyone else's answers `not_found`.
 */
import type { Generated, Kysely } from 'kysely';
import type {
  DocumentKind,
  DocumentSummary,
  DocumentVersionAuthor,
  DocumentVersionSummary,
  MarkdownDocument,
  SheetContent,
} from '../../../src/api/contract/index.ts';
import { blankSheetData } from '../../../src/api/contract/index.ts';
import { parseAddress } from '../../../src/lib/sheets/address.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { notFound, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type DocumentsTables = {
  documents: {
    id: string;
    org_id: string;
    owner_id: string;
    kind: Generated<DocumentKind>;
    title: string;
    body: string;
    /** Written as JSON text; read back parsed. */
    sheet: SheetContent | string | null;
    excerpt: string;
    search_text: string;
    version: number;
    created_at: Date | string;
    updated_at: Date | string;
  };
  document_versions: {
    document_id: string;
    owner_id: string;
    version: number;
    title: string;
    body: string;
    sheet: SheetContent | string | null;
    author: DocumentVersionAuthor;
    action: 'created' | 'edited' | null;
    summary: string | null;
    created_at: Date | string;
  };
};

export type DocumentsDb = Kysely<CoreTables & DocumentsTables>;

export const documentsDb = (db: Kysely<CoreTables>): DocumentsDb => db.$extendTables<DocumentsTables>();

export type DocumentRow = DocumentsTables['documents'] & { kind: DocumentKind };

const iso = (value: Date | string): string => new Date(value).toISOString();

const sheetOf = (value: SheetContent | string | null): SheetContent | null =>
  typeof value === 'string' ? (JSON.parse(value) as SheetContent) : value;

/** The whole document, as the contract answers it (`kind` only for a sheet: absent means markdown). */
export function documentView(row: {
  readonly id: string;
  readonly kind: DocumentKind;
  readonly title: string;
  readonly body: string;
  readonly sheet: SheetContent | string | null;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
  readonly version: number;
}): MarkdownDocument {
  const sheet = sheetOf(row.sheet);
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    version: row.version,
    ...(row.kind === 'sheet' && sheet !== null ? { kind: 'sheet' as const, sheet } : {}),
  };
}

export function summaryView(row: {
  readonly id: string;
  readonly kind: DocumentKind;
  readonly title: string;
  readonly excerpt: string;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
  readonly version: number;
}): DocumentSummary {
  return {
    id: row.id,
    title: row.title,
    excerpt: row.excerpt,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    version: row.version,
    ...(row.kind === 'sheet' ? { kind: 'sheet' as const } : {}),
  };
}

export function versionView(row: {
  readonly version: number;
  readonly created_at: Date | string;
  readonly author: DocumentVersionAuthor;
  readonly action: 'created' | 'edited' | null;
  readonly summary: string | null;
}): DocumentVersionSummary {
  return {
    version: row.version,
    createdAt: iso(row.created_at),
    author: row.author,
    ...(row.author === 'assistant' && row.action !== null ? { action: row.action } : {}),
    ...(row.author === 'assistant' && row.summary !== null ? { summary: row.summary } : {}),
  };
}

/** The owner's document, or `not_found` (anyone else's included). Inside `transaction()` before a write that it decides. */
export async function documentOr404(db: DocumentsDb, ownerId: string, id: string): Promise<DocumentRow> {
  if (!isUuid(id)) throw notFound('The document');
  const row = await db
    .selectFrom('documents')
    .selectAll()
    .where('id', '=', id)
    .where('owner_id', '=', ownerId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('The document');
  return row as DocumentRow;
}

/** A new spreadsheet's content when the create request brings none (the client's catalog names it "Sheet 1"). */
export const blankSheet = (): SheetContent => ({ sheets: [blankSheetData('sheet-1', 'Sheet 1')] });

/**
 * What the HTTP schema cannot check on its own: every cell inside its sheet's size, sheet names unique in the
 * workbook (any case), sheet ids unique.
 */
export function checkSheet(content: SheetContent): void {
  const names = new Set<string>();
  const ids = new Set<string>();
  for (const sheet of content.sheets) {
    const name = sheet.name.toLocaleLowerCase();
    if (names.has(name)) throw validation(`Two sheets are named "${sheet.name}".`);
    if (ids.has(sheet.id)) throw validation('Two sheets share an id.');
    names.add(name);
    ids.add(sheet.id);
    for (const address of Object.keys(sheet.cells)) {
      const cell = parseAddress(address);
      if (cell === null || cell.row >= sheet.rowCount || cell.col >= sheet.columnCount) {
        throw validation(`Cell ${address} is outside sheet "${sheet.name}".`);
      }
    }
  }
}

/** The stored text inputs of a workbook (formulas left out), sheet by sheet: search and the list's excerpt. */
export function sheetText(content: SheetContent | null): string {
  if (content === null) return '';
  return content.sheets
    .flatMap((sheet) =>
      Object.values(sheet.cells)
        .map((cell) => cell.input ?? '')
        .filter((input) => input !== '' && !input.startsWith('=')),
    )
    .join(' · ');
}

/** How many characters of the body a summary's excerpt keeps. */
const EXCERPT_LENGTH = 140;

/** The body as plain text: markdown markers, link targets and code fences dropped, whitespace folded. */
export function excerptOf(body: string): string {
  const text = body
    .replace(/^```.*$/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+)/gm, '')
    .replace(/^\s*\|?\s*-{3,}.*$/gm, '')
    .replace(/[*_~`|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length <= EXCERPT_LENGTH ? text : `${text.slice(0, EXCERPT_LENGTH).trimEnd()}…`;
}

/** The columns derived from a document's content: its excerpt and its search text. */
export function derived(
  kind: DocumentKind,
  title: string,
  body: string,
  sheet: SheetContent | null,
): {
  excerpt: string;
  search_text: string;
} {
  const text = sheetText(sheet);
  return {
    excerpt: excerptOf(kind === 'sheet' ? text : body),
    search_text: [title, body, text].join('\n').toLocaleLowerCase(),
  };
}

/** Keeps a copy of the document as it now is (its current version). */
export async function keepVersion(
  db: DocumentsDb,
  row: {
    readonly id: string;
    readonly owner_id: string;
    readonly version: number;
    readonly title: string;
    readonly body: string;
    readonly sheet: SheetContent | null;
  },
  now: Date,
  author: {
    readonly author: DocumentVersionAuthor;
    readonly action?: 'created' | 'edited';
    readonly summary?: string;
  } = {
    author: 'user',
  },
): Promise<void> {
  await db
    .insertInto('document_versions')
    .values({
      document_id: row.id,
      owner_id: row.owner_id,
      version: row.version,
      title: row.title,
      body: row.body,
      sheet: row.sheet === null ? null : JSON.stringify(row.sheet),
      author: author.author,
      action: author.action ?? null,
      summary: author.summary ?? null,
      created_at: now,
    })
    .execute();
}
