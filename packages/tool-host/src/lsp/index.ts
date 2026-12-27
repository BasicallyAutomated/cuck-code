/**
 * Language-server tools (protocol 1.4, A5.4): what a backend with servers plugs in. `languageServerHost` is the
 * backend part (`HostBackend.lsp`); its `lspDispatch` gives the dispatcher the five impls in its own call shape,
 * whether to announce them (only with at least one configured server) and the stop it runs at `dispose`. The
 * dispatcher itself imports only ./dispatch.ts, so a host without servers (the browser worker's) carries none of this.
 * docs/architecture/language-servers.md is the prose.
 */
import { noLanguageServer, type HostLsp, type LspDispatch, type LspDispatchDeps } from './dispatch.ts';
import { LanguageServers, type HostLanguageServers } from './servers.ts';
import { createLspImpls } from './tools.ts';

export {
  LanguageServerClient,
  DIAGNOSTICS_QUIET_MS,
  INITIALIZE_TIMEOUT_MS,
  MAX_OPEN_DOCUMENTS,
  QUERY_SETTLE_MS,
  languageIdOf,
  type LanguageServerSpec,
  type LspProcess,
} from './client.ts';
export { fileUri, relativeOf, uriPath, slashPath, type RootSpec } from './convert.ts';
export { encodeFrame, FrameReader, RpcConnection, type Json } from './jsonrpc.ts';
export {
  extensionOf,
  LanguageServers,
  type HostLanguageServers,
  type LspSpawner,
  type LspSpawnOptions,
} from './servers.ts';
export { createLspImpls, type LspToolDeps } from './tools.ts';
export { noLanguageServer, ReportingSet, type HostLsp, type LspDispatch, type LspDispatchDeps } from './dispatch.ts';

/** The backend part (`HostBackend.lsp`) over `config`'s servers: the Node backend gives the host this. */
export function languageServerHost(config: HostLanguageServers): HostLsp {
  return { open: (env, deps) => lspDispatch(config, env, deps) };
}

export function lspDispatch(
  backend: HostLanguageServers | undefined,
  env: Readonly<Record<string, string>>,
  deps: LspDispatchDeps,
): LspDispatch {
  if (backend === undefined || backend.servers.length === 0) return noLanguageServer();
  const servers = new LanguageServers(backend, env);
  const impls = createLspImpls({ ...deps, servers });
  return {
    announced: true,
    impls: {
      'lsp.definition': (call, signal) => impls['lsp.definition'](call.input, signal),
      'lsp.references': (call, signal) => impls['lsp.references'](call.input, signal),
      'lsp.hover': (call, signal) => impls['lsp.hover'](call.input, signal),
      'lsp.symbols': (call, signal) => impls['lsp.symbols'](call.input, signal),
      'lsp.diagnostics': (call, signal) => impls['lsp.diagnostics'](call.input, signal),
    },
    touched: (rel) => {
      servers.touched(rel);
    },
    dispose: async () => {
      await servers.dispose();
    },
  };
}
