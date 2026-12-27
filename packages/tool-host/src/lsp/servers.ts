/**
 * The project's language servers: which configured server handles a file (by extension), started on first use with
 * the host's scrubbed environment in the project folder, restarted when it died, stopped with the host.
 */
import { ToolFailure } from '../protocol/errors.ts';
import { LanguageServerClient, type LanguageServerSpec, type LspProcess } from './client.ts';
import type { RootSpec } from './convert.ts';

export interface LspSpawnOptions {
  /** The project folder (absolute). */
  readonly cwd: string;
  /** The complete, scrubbed environment. */
  readonly env: Readonly<Record<string, string>>;
}

/** Starts a server process (Node: child_process; tests: an in-memory server). */
export interface LspSpawner {
  spawn(spec: LanguageServerSpec, options: LspSpawnOptions): LspProcess;
}

/** A backend's language servers, as `languageServerHost` (./index.ts) turns them into its `HostBackend.lsp`. */
export interface HostLanguageServers {
  readonly servers: readonly LanguageServerSpec[];
  readonly spawner: LspSpawner;
  /** The project folder as given (servers get URIs under it). */
  readonly rootAbsolute: string;
  /** Every spelling of the root a server may answer with (as given, resolved), and case folding on Windows. */
  readonly rootSpec: RootSpec;
}

/** `src/a.TS` → `.ts`; '' without one. */
export function extensionOf(rel: string): string {
  const name = rel.slice(rel.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot).toLowerCase();
}

export class LanguageServers {
  readonly #config: HostLanguageServers;
  readonly #env: Readonly<Record<string, string>>;
  readonly #running = new Map<string, Promise<LanguageServerClient>>();
  /** Files the host changed since a server last looked, by server id. */
  readonly #dirty = new Map<string, Set<string>>();
  #disposed = false;

  constructor(config: HostLanguageServers, env: Readonly<Record<string, string>>) {
    this.#config = config;
    this.#env = env;
  }

  /** The configured server for a file, or null. */
  specFor(rel: string): LanguageServerSpec | null {
    const extension = extensionOf(rel);
    if (extension === '') return null;
    return this.#config.servers.find((spec) => spec.extensions.includes(extension)) ?? null;
  }

  /** The host wrote, moved or deleted `rel`: the next call of its server hands the server the new state first. */
  touched(rel: string): void {
    const spec = this.specFor(rel);
    if (spec === null) return;
    let set = this.#dirty.get(spec.id);
    if (set === undefined) {
      set = new Set();
      this.#dirty.set(spec.id, set);
    }
    set.add(rel);
  }

  /** And forgets them. */
  takeTouched(spec: LanguageServerSpec): string[] {
    const set = this.#dirty.get(spec.id);
    this.#dirty.delete(spec.id);
    return set === undefined ? [] : [...set];
  }

  /** The running client for `spec`, started (or restarted after a crash) now if needed. */
  async client(spec: LanguageServerSpec, signal: AbortSignal): Promise<LanguageServerClient> {
    if (this.#disposed) throw new ToolFailure('cancelled', 'the host is shutting down');
    const existing = this.#running.get(spec.id);
    if (existing !== undefined) {
      const client = await existing.catch(() => null);
      if (client !== null && !client.dead) return client;
      this.#running.delete(spec.id);
    }
    const starting = this.#start(spec, signal);
    this.#running.set(spec.id, starting);
    starting.catch(() => {
      if (this.#running.get(spec.id) === starting) this.#running.delete(spec.id);
    });
    return starting;
  }

  async #start(spec: LanguageServerSpec, signal: AbortSignal): Promise<LanguageServerClient> {
    let process: LspProcess;
    try {
      process = this.#config.spawner.spawn(spec, { cwd: this.#config.rootAbsolute, env: this.#env });
    } catch (error) {
      throw new ToolFailure('io_error', `the ${spec.id} language server did not start`, {
        server: spec.id,
        reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown',
      });
    }
    const client = new LanguageServerClient(spec, process, this.#config.rootSpec, this.#config.rootAbsolute);
    try {
      await client.initialize(signal);
    } catch (error) {
      await client.stop();
      if (signal.aborted) throw error;
      throw new ToolFailure('io_error', `the ${spec.id} language server did not initialize`, {
        server: spec.id,
        reason: error instanceof Error ? error.message.slice(0, 200) : 'unknown',
      });
    }
    return client;
  }

  async dispose(): Promise<void> {
    this.#disposed = true;
    const clients = await Promise.all([...this.#running.values()].map((running) => running.catch(() => null)));
    this.#running.clear();
    await Promise.all(clients.map((client) => (client === null ? Promise.resolve() : client.stop())));
  }
}
