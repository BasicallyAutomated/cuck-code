/**
 * The five `lsp.*` tools over the project's language servers (./servers.ts). The dispatcher (../host/dispatch.ts)
 * has already validated the input, checked the host announces the tool and put the call through the gate (they are
 * `read` tools); what is left is confinement, which these impls get from the dispatcher's own helpers so the rule is
 * the one every file tool follows: `filePath` refuses a path outside the root and a protected one, and `readText`
 * follows symlinks only inside the root.
 */
import { ToolFailure } from '../protocol/errors.ts';
import {
  LSP_LIMITS,
  type LspDiagnosticsOutput,
  type LspFileDiagnostics,
  type LspHoverOutput,
  type LspLocationsOutput,
  type LspPositionInput,
  type LspReferencesInput,
  type LspSymbolsOutput,
  type LspToolName,
  type LspToolSignatures,
} from '../protocol/lsp.ts';
import { MAX_OPEN_DOCUMENTS, QUERY_SETTLE_MS, type LanguageServerClient } from './client.ts';
import { asObject, diagnosticOf, hoverText, locationsOf, lspPosition, rangeOf, symbolsOf } from './convert.ts';
import { extensionOf, type LanguageServers } from './servers.ts';
import type { LspDispatchDeps } from './dispatch.ts';

export interface LspToolDeps extends LspDispatchDeps {
  readonly servers: LanguageServers;
}

export type LspImpl<T extends LspToolName> = (
  input: LspToolSignatures[T]['input'],
  signal: AbortSignal,
) => Promise<LspToolSignatures[T]['output']>;

interface Prepared {
  readonly client: LanguageServerClient;
  readonly rel: string;
  readonly uri: string;
  readonly etag: string;
}

export function createLspImpls(deps: LspToolDeps): { readonly [T in LspToolName]: LspImpl<T> } {
  /**
   * Hands the server the current state of every file it holds open and of every file the host changed since: an
   * answer about one file never rests on a stale copy of another (a definition in a file the agent just edited).
   */
  async function refresh(client: LanguageServerClient, except: string): Promise<void> {
    const open = new Set(client.openDocuments());
    const touched = deps.servers.takeTouched(client.spec).filter((rel) => !open.has(rel));
    const room = Math.max(0, MAX_OPEN_DOCUMENTS - open.size);
    for (const rel of [...open, ...touched.slice(0, room)]) {
      if (rel === except) continue;
      try {
        const { text, etag } = await deps.readText(rel);
        client.sync(rel, text, etag, extensionOf(rel));
      } catch {
        client.close(rel);
      }
    }
  }

  /** Confines the path, finds its server, reads the file as it is now and hands that to the server. */
  async function prepare(path: string, signal: AbortSignal, settle = true): Promise<Prepared> {
    const rel = deps.filePath(path);
    const spec = deps.servers.specFor(rel);
    if (spec === null) {
      throw new ToolFailure('unsupported', `no language server handles ${extensionOf(rel) || 'this file'}`, {
        path: rel,
      });
    }
    const { text, etag } = await deps.readText(rel);
    const client = await deps.servers.client(spec, signal);
    await refresh(client, rel);
    const changed = client.sync(rel, text, etag, extensionOf(rel));
    if (settle && changed) await client.diagnostics(rel, QUERY_SETTLE_MS, signal);
    return { client, rel, uri: client.uriOf(rel), etag };
  }

  const at = (prepared: Prepared, input: LspPositionInput) => ({
    textDocument: { uri: prepared.uri },
    position: lspPosition(input.line, input.column),
  });

  async function locations(
    method: 'textDocument/definition' | 'textDocument/references',
    input: LspReferencesInput,
    signal: AbortSignal,
  ): Promise<LspLocationsOutput> {
    const prepared = await prepare(input.path, signal);
    const params =
      method === 'textDocument/references'
        ? { ...at(prepared, input), context: { includeDeclaration: input.includeDeclaration ?? true } }
        : at(prepared, input);
    const answer = await prepared.client.request(method, params, signal);
    const limit = Math.min(input.limit ?? LSP_LIMITS.maxLocations, LSP_LIMITS.maxLocations);
    const found = locationsOf(answer, prepared.client.rootSpec, limit);
    return { server: prepared.client.spec.id, ...found };
  }

  async function diagnosticsOf(path: string, waitMs: number, signal: AbortSignal): Promise<LspFileDiagnostics> {
    const rel = deps.filePath(path);
    const spec = deps.servers.specFor(rel);
    if (spec === null) {
      const { etag } = await deps.readText(rel);
      return { path: rel, etag, server: null, settled: false, diagnostics: [], truncated: false };
    }
    const prepared = await prepare(rel, signal, false);
    const waited = await prepared.client.diagnostics(prepared.rel, waitMs, signal);
    const all = waited.items.map(diagnosticOf).filter((item) => item !== null);
    return {
      path: prepared.rel,
      etag: prepared.etag,
      server: spec.id,
      settled: waited.settled,
      diagnostics: all.slice(0, LSP_LIMITS.maxDiagnosticsPerFile),
      truncated: all.length > LSP_LIMITS.maxDiagnosticsPerFile,
    };
  }

  return {
    'lsp.definition': (input, signal) => locations('textDocument/definition', input, signal),
    'lsp.references': (input, signal) => locations('textDocument/references', input, signal),
    'lsp.hover': async (input, signal): Promise<LspHoverOutput> => {
      const prepared = await prepare(input.path, signal);
      const answer = await prepared.client.request('textDocument/hover', at(prepared, input), signal);
      const range = rangeOf(asObject(answer)?.['range']) ?? null;
      return { server: prepared.client.spec.id, text: answer === null ? null : hoverText(answer), range };
    },
    'lsp.symbols': async (input, signal): Promise<LspSymbolsOutput> => {
      const prepared = await prepare(input.path, signal);
      const answer = await prepared.client.request(
        'textDocument/documentSymbol',
        { textDocument: { uri: prepared.uri } },
        signal,
      );
      return { server: prepared.client.spec.id, path: prepared.rel, ...symbolsOf(answer) };
    },
    'lsp.diagnostics': async (input, signal): Promise<LspDiagnosticsOutput> => {
      const waitMs = input.waitMs ?? LSP_LIMITS.defaultWaitMs;
      const unique = [...new Set(input.paths)];
      // Every file is handed to its server first, then all wait together under the same budget.
      const files = await Promise.all(unique.map((path) => diagnosticsOf(path, waitMs, signal)));
      return { files };
    },
  };
}
