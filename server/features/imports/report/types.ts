/**
 * The import report as it is kept on the item (A2d.7): the sections a person sees, plus what each entry does when its
 * section is accepted (`target`) and the content hash of every entry the analysis proposed, including those a
 * re-import left out as unchanged, so the next re-import can tell what differs (A2d.8).
 */
import type {
  CodeImportEntry,
  CodeImportReport,
  CodeImportSection,
  CodeImportSectionKey,
} from '../../../../src/api/contract/index.ts';

/** Where an accepted entry goes: a file in the project (its path), a memory, or nothing beyond the record. */
export type EntryTarget =
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'memory' }
  | { readonly kind: 'secret'; readonly name: string }
  | { readonly kind: 'record' };

export interface StoredEntry extends CodeImportEntry {
  readonly target: EntryTarget;
  readonly hash: string;
}

export interface StoredSection extends Omit<CodeImportSection, 'entries'> {
  readonly entries: readonly StoredEntry[];
  /** The entries an accept took (after omissions), with the person's edits applied. */
  readonly accepted: readonly { readonly id: string; readonly body: string }[];
}

export interface StoredReport {
  readonly files: CodeImportReport['files'];
  readonly sections: readonly StoredSection[];
  /** Every proposed entry's hash by id (shown or left out as unchanged): the next re-import's base. */
  readonly hashes: Readonly<Record<string, string>>;
}

export type SectionKey = CodeImportSectionKey;
