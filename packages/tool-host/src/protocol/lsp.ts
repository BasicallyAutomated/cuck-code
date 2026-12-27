/**
 * Protocol 1.4's language-server tools (ledger A5.4, docs/architecture/language-servers.md): go to definition, find
 * references, hover, a file's symbols and diagnostics, answered by a language server the HOST starts per project and
 * language, inside the same sandbox or worker as every other tool. They are `read` tools: they look, never change a
 * file, and the gate treats them like `fs.read`. They are minor 4's additions; until the version's owner bumps
 * `TOOL_PROTOCOL_VERSION` (./version.ts) a host announces them in `hello.tools` under 1.3, and a client calls them only
 * when announced, as for every tool.
 *
 * Conventions on top of ./tools.ts's:
 *
 *  - **Positions** are 1-based lines and 1-based columns in UTF-16 code units (what `fs.grep` reports, so a grep
 *    match can be passed straight in). A range's `end` is exclusive, like LSP's.
 *  - **Paths** in and out are root-relative. A location the server answers outside the project (a library's own
 *    `.d.ts` in a global folder) is never shown: it is counted in `outsideRoot` instead.
 *  - **Snapshots.** Before every call the host reads the file as it is NOW and, if the server holds an older copy,
 *    sends it the new text first; diagnostics are reported against that content's etag, and only from a publish the
 *    server made after it, so an answer never describes a file as it was before an edit.
 *  - A file no configured server handles answers `unsupported` (definition, references, hover, symbols) or appears
 *    in a diagnostics answer with `server: null`, which says "nobody checked it", not.
 */

/** The tools protocol 1.4 added. A host announces them only when it has at least one language server configured. */
export const LSP_TOOL_NAMES = [
  'lsp.definition',
  'lsp.references',
  'lsp.hover',
  'lsp.symbols',
  'lsp.diagnostics',
] as const;

export type LspToolName = (typeof LSP_TOOL_NAMES)[number];

export interface LspPosition {
  /** 1-based. */
  readonly line: number;
  /** 1-based, in UTF-16 code units. */
  readonly column: number;
}

/** `end` is exclusive. */
export interface LspRange {
  readonly start: LspPosition;
  readonly end: LspPosition;
}

export interface LspLocation {
  readonly path: string;
  readonly range: LspRange;
}

/** A place in a file: what definition, references and hover ask about. */
export interface LspPositionInput {
  readonly path: string;
  readonly line: number;
  readonly column: number;
}

export interface LspLocationsOutput {
  /** The server that answered (its configured id, such as `typescript`). */
  readonly server: string;
  readonly locations: readonly LspLocation[];
  /** Locations the server gave outside the project, left out. */
  readonly outsideRoot: number;
  /** More than `limit` (or the host's cap) were found. */
  readonly truncated: boolean;
}

export interface LspReferencesInput extends LspPositionInput {
  /** Count the declaration itself as a reference (default true). */
  readonly includeDeclaration?: boolean;
  /** At most this many locations (default and cap 500). */
  readonly limit?: number;
}

export interface LspHoverOutput {
  readonly server: string;
  /** What the server shows there (type, signature, docs) as plain text or Markdown; null when it has nothing. */
  readonly text: string | null;
  readonly range: LspRange | null;
}

export interface LspSymbolsInput {
  readonly path: string;
}

export interface LspSymbol {
  readonly name: string;
  /** LSP's SymbolKind as a lower-case word (`function`, `class`, `variable`, …). */
  readonly kind: string;
  readonly detail: string | null;
  /** The whole symbol (its body included). */
  readonly range: LspRange;
  /** Its name. */
  readonly selection: LspRange;
  /** The symbol it is nested in, if any. */
  readonly container: string | null;
  /** 0 for a top-level symbol. */
  readonly depth: number;
}

export interface LspSymbolsOutput {
  readonly server: string;
  readonly path: string;
  /** Depth-first, in the server's order. */
  readonly symbols: readonly LspSymbol[];
  readonly truncated: boolean;
}

export interface LspDiagnosticsInput {
  /** Files to check (1 to 50). */
  readonly paths: readonly string[];
  /** How long to wait for the server to finish checking a changed file, in ms (default 5000, at most 60000). */
  readonly waitMs?: number;
}

export type LspSeverity = 'error' | 'warning' | 'information' | 'hint';

export interface LspDiagnostic {
  readonly range: LspRange;
  readonly severity: LspSeverity;
  readonly message: string;
  readonly source: string | null;
  readonly code: string | null;
}

export interface LspFileDiagnostics {
  readonly path: string;
  /** The etag of the content these diagnostics describe: the file as it was when this call read it. */
  readonly etag: string;
  /** Null: no configured server handles this file (nothing was checked; not "no problems"). */
  readonly server: string | null;
  /** False when `waitMs` ran out before the server reported on this content; `diagnostics` is then empty. */
  readonly settled: boolean;
  readonly diagnostics: readonly LspDiagnostic[];
  /** More diagnostics than the host's cap. */
  readonly truncated: boolean;
}

export interface LspDiagnosticsOutput {
  readonly files: readonly LspFileDiagnostics[];
}

export interface LspToolSignatures {
  readonly 'lsp.definition': { readonly input: LspPositionInput; readonly output: LspLocationsOutput };
  readonly 'lsp.references': { readonly input: LspReferencesInput; readonly output: LspLocationsOutput };
  readonly 'lsp.hover': { readonly input: LspPositionInput; readonly output: LspHoverOutput };
  readonly 'lsp.symbols': { readonly input: LspSymbolsInput; readonly output: LspSymbolsOutput };
  readonly 'lsp.diagnostics': { readonly input: LspDiagnosticsInput; readonly output: LspDiagnosticsOutput };
}

/** Hard caps a host applies (the same on every host). */
export const LSP_LIMITS = {
  maxLocations: 500,
  maxSymbols: 2_000,
  maxDiagnosticsPerFile: 200,
  maxDiagnosticPaths: 50,
  maxHoverChars: 8_000,
  defaultWaitMs: 5_000,
  maxWaitMs: 60_000,
  /** A position's line or column. */
  maxPosition: 10_000_000,
} as const;
