/**
 * What the dispatcher (../host/dispatch.ts) knows of the language-server tools (protocol 1.4, A5.4): the shape it
 * plugs in, the set that reports what it changed, and the stand-in for a host with no language server. It stays this
 * small on purpose: every host imports the dispatcher, the browser worker's in-memory host included, and that one can
 * never start a server, so the client, the JSON-RPC framing and the converters (./index.ts) reach a host only through
 * its backend (`HostBackend.lsp`, given by the Node backend), never through the dispatcher's own imports.
 */
import { ToolFailure } from '../protocol/errors.ts';
import type { LspToolName } from '../protocol/lsp.ts';
import type { ToolCallOf, ToolOutput } from '../protocol/tools.ts';

type DispatchImpl<T extends LspToolName> = (call: ToolCallOf<T>, signal: AbortSignal) => Promise<ToolOutput<T>>;

export interface LspDispatch {
  /** Announce the `lsp.*` tools: a server is configured. */
  readonly announced: boolean;
  readonly impls: { readonly [T in LspToolName]: DispatchImpl<T> };
  /** The host changed `rel` (a write, an edit, a move, a delete, a restore). */
  touched(rel: string): void;
  dispose(): Promise<void>;
}

/** The dispatcher's own confinement helpers, which the `lsp.*` impls use for every path (./tools.ts). */
export interface LspDispatchDeps {
  /** Normalizes and confines a path for the file tools (`outside_root`, `protected_path`). */
  readonly filePath: (path: string) => string;
  /** The file's text now (`not_found`, `is_a_directory`, `binary_file`, `outside_root` through a symlink). */
  readonly readText: (rel: string) => Promise<{ readonly text: string; readonly etag: string }>;
}

/** What a backend gives the host for `lsp.*` (absent: the tools are not announced). */
export interface HostLsp {
  /** The tools over this backend's servers, with the host's scrubbed environment and its confinement helpers. */
  open(env: Readonly<Record<string, string>>, deps: LspDispatchDeps): LspDispatch;
}

/** A set that also reports every path added to it (the dispatcher's record of what it changed). */
export class ReportingSet extends Set<string> {
  readonly #onAdd: (value: string) => void;
  constructor(onAdd: (value: string) => void) {
    super();
    this.#onAdd = onAdd;
  }
  override add(value: string): this {
    this.#onAdd(value);
    return super.add(value);
  }
}

/** A host with no language server: nothing announced, and a call that arrives anyway answers `unsupported`. */
export function noLanguageServer(): LspDispatch {
  const missing = (): never => {
    throw new ToolFailure('unsupported', 'this host has no language server');
  };
  return {
    announced: false,
    impls: {
      'lsp.definition': missing,
      'lsp.references': missing,
      'lsp.hover': missing,
      'lsp.symbols': missing,
      'lsp.diagnostics': missing,
    },
    touched: () => undefined,
    dispose: () => Promise.resolve(),
  };
}
