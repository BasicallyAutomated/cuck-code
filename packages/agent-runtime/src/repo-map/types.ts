/**
 * The repo map and code-search index (A2.25, § Harness ideas 11): modules, files, their symbols and the imports
 * between modules, built from a `RepoSource` (the sandbox's tool host reads the files; a test passes a fixture).
 * Pure data: what a change touches and who depends on it come from `query.ts`.
 */

export interface RepoFileEntry {
  readonly path: string;
  readonly size: number;
  readonly mtimeMs: number;
}

/** Where the files are: the project's tree through the tool host in the sandbox, or a fixture in a test. */
export interface RepoSource {
  list(signal: AbortSignal): Promise<readonly RepoFileEntry[]>;
  /** The file's text, or null when it cannot be read as text. */
  read(path: string, signal: AbortSignal): Promise<string | null>;
}

export type SymbolKind = 'function' | 'class' | 'interface' | 'type' | 'const' | 'enum' | 'struct' | 'trait' | 'module';

export interface RepoSymbol {
  readonly name: string;
  readonly kind: SymbolKind;
  readonly path: string;
  /** 1-based. */
  readonly line: number;
  readonly exported: boolean;
}

export interface RepoImport {
  /** The importing file. */
  readonly from: string;
  readonly line: number;
  /** The specifier as written (`./x.ts`, `@cuckcode/memory`, `..models`). */
  readonly specifier: string;
  /** The file it resolves to inside the repo, or null (a package outside it, or unresolved). */
  readonly resolved: string | null;
}

export interface RepoFile {
  readonly path: string;
  readonly size: number;
  readonly mtimeMs: number;
  readonly module: string;
  readonly language: string | null;
  readonly symbols: readonly RepoSymbol[];
  readonly imports: readonly RepoImport[];
}

export interface RepoModule {
  /** The module's root folder (`packages/memory`, `server/features/fleet`; `.` for loose root files). */
  readonly id: string;
  /** Its package name when it has a manifest (`@cuckcode/memory`), else null. */
  readonly packageName: string | null;
  readonly fileCount: number;
}

export interface ModuleEdge {
  readonly from: string;
  readonly to: string;
  /** The first file and line that makes the edge, for the `why` chain. */
  readonly via: { readonly path: string; readonly line: number; readonly specifier: string };
}

export interface RepoIndex {
  readonly builtAt: number;
  readonly files: readonly RepoFile[];
  readonly modules: readonly RepoModule[];
  readonly edges: readonly ModuleEdge[];
}
