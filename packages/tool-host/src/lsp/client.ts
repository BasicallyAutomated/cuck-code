/**
 * One running language server for one project: the `initialize` handshake, the documents it holds, and the
 * diagnostics it publishes. Everything the host asks goes through `sync` first, which hands the server the file as
 * the host read it NOW (open, or a full-text change with a new version), so no answer describes an older copy.
 *
 * Diagnostics freshness: every `publishDiagnostics` the server sends gets a sequence number. A document remembers
 * the sequence at its last sync; only a publish made AFTER it (and, when the server says which version it checked,
 * of that version) counts, and the host then waits a short quiet period for the server's follow-up publish
 * (tsserver reports syntax first, then types) before it answers.
 */
import type { Json } from './jsonrpc.ts';
import { RpcConnection } from './jsonrpc.ts';
import { asObject, fileUri, type RootSpec } from './convert.ts';

/** One configured language server (a host's setting, never a model's input). */
export interface LanguageServerSpec {
  /** Short id, shown in answers (`typescript`). */
  readonly id: string;
  /** File extensions it handles, with the dot, lower case (`.ts`). */
  readonly extensions: readonly string[];
  /** The program and its arguments (no shell). */
  readonly command: readonly string[];
  /** LSP language ids by extension (default: the extension without its dot). */
  readonly languageIds?: Readonly<Record<string, string>>;
  readonly initializationOptions?: Json;
}

/** A started server process: bytes in and out. */
export interface LspProcess {
  write(bytes: Uint8Array): void;
  onData(listener: (chunk: Uint8Array) => void): void;
  onExit(listener: (code: number | null) => void): void;
  kill(): void;
}

/** How long the server may take to answer `initialize` (a cold tsserver loads the whole project). */
export const INITIALIZE_TIMEOUT_MS = 60_000;
/** How long the host waits after a fresh publish for the server's follow-up one. */
export const DIAGNOSTICS_QUIET_MS = 400;
/**
 * How long a query (definition, references, hover, symbols) waits, after it handed the server new content, for the
 * server to report on that content: its first report is the sign it has loaded the project and read the change (a
 * cold tsserver answers a definition with the import alias until then).
 */
export const QUERY_SETTLE_MS = 15_000;
/** At most this many files are held open (the queried ones, plus the ones the host changed). */
export const MAX_OPEN_DOCUMENTS = 200;

interface OpenDocument {
  readonly uri: string;
  version: number;
  etag: string;
  /** The publish sequence when this content was handed to the server. */
  syncedAt: number;
}

interface Published {
  readonly seq: number;
  /** When it arrived (ms since the epoch). */
  readonly at: number;
  readonly version: number | null;
  readonly items: readonly Json[];
}

export interface DiagnosticsWait {
  /** The server reported on this content in time. */
  readonly settled: boolean;
  readonly items: readonly Json[];
}

export function languageIdOf(spec: LanguageServerSpec, extension: string): string {
  return spec.languageIds?.[extension] ?? extension.replace(/^\./, '');
}

export class LanguageServerClient {
  readonly spec: LanguageServerSpec;
  readonly #process: LspProcess;
  readonly #rpc: RpcConnection;
  readonly #root: RootSpec;
  readonly #rootAbsolute: string;
  readonly #documents = new Map<string, OpenDocument>();
  readonly #published = new Map<string, Published>();
  readonly #waiters = new Set<() => void>();
  #seq = 0;
  #exited = false;

  constructor(spec: LanguageServerSpec, process: LspProcess, root: RootSpec, rootAbsolute: string) {
    this.spec = spec;
    this.#process = process;
    this.#root = root;
    this.#rootAbsolute = rootAbsolute;
    this.#rpc = new RpcConnection(
      (bytes) => {
        process.write(bytes);
      },
      (method, params) => {
        this.#onNotification(method, params);
      },
    );
    process.onData((chunk) => {
      this.#rpc.feed(chunk);
    });
    process.onExit(() => {
      this.#exited = true;
      this.#rpc.close();
      this.#wake();
    });
  }

  /** The process is gone (it crashed or was stopped): the manager starts a new one. */
  get dead(): boolean {
    return this.#exited || this.#rpc.closed;
  }

  get rootSpec(): RootSpec {
    return this.#root;
  }

  async initialize(signal: AbortSignal): Promise<void> {
    const rootUri = fileUri(this.#rootAbsolute);
    const timeout = AbortSignal.timeout(INITIALIZE_TIMEOUT_MS);
    await this.#rpc.request(
      'initialize',
      {
        processId: null,
        rootUri,
        workspaceFolders: [{ uri: rootUri, name: 'project' }],
        capabilities: {
          workspace: { configuration: true, workspaceFolders: true },
          window: { workDoneProgress: false },
          textDocument: {
            synchronization: { dynamicRegistration: false, didSave: false, willSave: false },
            publishDiagnostics: { versionSupport: true, relatedInformation: false },
            definition: { linkSupport: true },
            references: {},
            hover: { contentFormat: ['markdown', 'plaintext'] },
            documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          },
        },
        initializationOptions: this.spec.initializationOptions ?? null,
      },
      AbortSignal.any([signal, timeout]),
    );
    this.#rpc.notify('initialized', {});
  }

  #onNotification(method: string, params: Json): void {
    if (method !== 'textDocument/publishDiagnostics') return;
    const object = asObject(params);
    const uri = object?.['uri'];
    const items = object?.['diagnostics'];
    if (typeof uri !== 'string' || !Array.isArray(items)) return;
    this.#seq += 1;
    const version = object?.['version'];
    this.#published.set(uri, {
      seq: this.#seq,
      at: Date.now(),
      version: typeof version === 'number' ? version : null,
      items,
    });
    this.#wake();
  }

  #wake(): void {
    for (const waiter of [...this.#waiters]) waiter();
  }

  uriOf(rel: string): string {
    return fileUri(rel === '.' ? this.#rootAbsolute : `${this.#rootAbsolute.replace(/[\\/]+$/, '')}/${rel}`);
  }

  /**
   * Hands the server `text` (the file as the host just read it): `didOpen` the first time, a full `didChange` with a
   * new version when its etag differs from what the server holds, nothing when it is the same content.
   */
  sync(rel: string, text: string, etag: string, extension: string): boolean {
    const known = this.#documents.get(rel);
    if (known?.etag === etag) return false;
    if (known === undefined) {
      const document: OpenDocument = { uri: this.uriOf(rel), version: 1, etag, syncedAt: this.#seq };
      this.#documents.set(rel, document);
      this.#rpc.notify('textDocument/didOpen', {
        textDocument: { uri: document.uri, languageId: languageIdOf(this.spec, extension), version: 1, text },
      });
      return true;
    }
    known.version += 1;
    known.etag = etag;
    known.syncedAt = this.#seq;
    this.#rpc.notify('textDocument/didChange', {
      textDocument: { uri: known.uri, version: known.version },
      contentChanges: [{ text }],
    });
    return true;
  }

  /** The files the server holds open (root-relative). */
  openDocuments(): string[] {
    return [...this.#documents.keys()];
  }

  /** The file is gone (deleted, moved, now unreadable): the server forgets its copy. */
  close(rel: string): void {
    const document = this.#documents.get(rel);
    if (document === undefined) return;
    this.#documents.delete(rel);
    this.#rpc.notify('textDocument/didClose', { textDocument: { uri: document.uri } });
  }

  /** A publish for the document's CURRENT content: made after its last sync, and of its version when one is given. */
  #fresh(rel: string): Published | null {
    const document = this.#documents.get(rel);
    if (document === undefined) return null;
    const published = this.#published.get(document.uri);
    if (published === undefined || published.seq <= document.syncedAt) return null;
    if (published.version !== null && published.version !== document.version) return null;
    return published;
  }

  /** Waits (at most `waitMs`) for a fresh publish and its quiet period; never throws for a timeout. */
  async diagnostics(rel: string, waitMs: number, signal: AbortSignal): Promise<DiagnosticsWait> {
    const deadline = Date.now() + waitMs;
    for (;;) {
      if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('cancelled');
      const fresh = this.#fresh(rel);
      const now = Date.now();
      const quietUntil = fresh === null ? 0 : fresh.at + DIAGNOSTICS_QUIET_MS;
      if (fresh !== null && (now >= quietUntil || now >= deadline || this.dead))
        return { settled: true, items: fresh.items };
      if (fresh === null && (now >= deadline || this.dead)) return { settled: false, items: [] };
      const until = fresh === null ? deadline : Math.min(quietUntil, deadline);
      await this.#sleep(Math.max(1, until - now), signal);
    }
  }

  #sleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.#waiters.delete(done);
        signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.#waiters.add(done);
      signal.addEventListener('abort', done, { once: true });
    });
  }

  request(method: string, params: Json, signal: AbortSignal): Promise<Json> {
    return this.#rpc.request(method, params, signal);
  }

  /** `shutdown` and `exit`, then the process is killed whatever it answered. */
  async stop(): Promise<void> {
    if (!this.dead) {
      try {
        await this.#rpc.request('shutdown', null, AbortSignal.timeout(500));
        this.#rpc.notify('exit', null);
      } catch {
        // A server that does not answer is killed below.
      }
    }
    this.#rpc.close();
    this.#process.kill();
  }
}
