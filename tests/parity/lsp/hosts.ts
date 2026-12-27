/**
 * The hosts the language-server parity suite runs on: the Node host in process, the Node host behind the wire
 * (every frame serialized) and the Rust host as its own process over stdio (`TOOL_HOST_RUST_BIN`). Each is given the
 * fixture's TypeScript server explicitly (`lsp.servers` / `--lsp-server`), or none at all for the negative controls.
 */
import { realpath, rm } from 'node:fs/promises';
import { materialize } from '../../../packages/tool-host/conformance/factories.ts';
import type { ConformanceFixture } from '../../../packages/tool-host/conformance/fixture.ts';
import { createNodeToolHost, spawnToolHost } from '../../../packages/tool-host/src/node/index.ts';
import type { HostHello } from '../../../packages/tool-host/src/protocol/messages.ts';
import type { ToolResult } from '../../../packages/tool-host/src/protocol/tools.ts';
import { channelPair } from '../../../packages/tool-host/src/wire/channel.ts';
import { connectToolHost } from '../../../packages/tool-host/src/wire/client.ts';
import { serveToolHost } from '../../../packages/tool-host/src/wire/server.ts';
import { typescriptSpec, typescriptSpecJson } from './fixture.ts';

export interface LspHost {
  readonly hello: Omit<HostHello, 'type'>;
  call(tool: string, input: unknown, timeoutMs?: number): Promise<ToolResult>;
  readonly root: string;
  cleanup(): Promise<void>;
}

/** Protected on every host the suite starts. */
export const PROTECT = ['src/private*.ts'];

/** `withServer`: the fixture's TypeScript server is configured; false: none (the host must not announce `lsp.*`). */
export type LspHostFactory = (fixture: ConformanceFixture, withServer: boolean) => Promise<LspHost>;

let counter = 0;
const nextId = () => {
  counter += 1;
  return `lsp${String(counter)}`;
};

function env(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined) out[name] = value;
  return out;
}

export const nodeLspFactory: LspHostFactory = async (fixture, withServer) => {
  const { root, base } = await materialize(fixture);
  const host = await createNodeToolHost({
    root,
    env: env(),
    permissions: { mode: 'acceptEdits' },
    protectedPaths: PROTECT,
    lsp: withServer ? { servers: [typescriptSpec()] } : false,
  });
  return {
    hello: host.hello(),
    call: (tool, input, timeoutMs) =>
      host.call({ id: nextId(), tool, input, ...(timeoutMs === undefined ? {} : { timeoutMs }) }),
    root: host.fs.root,
    cleanup: async () => {
      await host.dispose();
      await rm(base, { recursive: true, force: true });
    },
  };
};

export const nodeWireLspFactory: LspHostFactory = async (fixture, withServer) => {
  const { root, base } = await materialize(fixture);
  const host = await createNodeToolHost({
    root,
    env: env(),
    permissions: { mode: 'acceptEdits' },
    protectedPaths: PROTECT,
    lsp: withServer ? { servers: [typescriptSpec()] } : false,
  });
  const [hostSide, clientSide] = channelPair();
  serveToolHost(host, hostSide);
  const remote = await connectToolHost(clientSide, {});
  return {
    hello: remote.hello,
    call: (tool, input, timeoutMs) =>
      remote.call({ id: nextId(), tool, input, ...(timeoutMs === undefined ? {} : { timeoutMs }) }),
    root: host.fs.root,
    cleanup: async () => {
      remote.close();
      await host.dispose();
      await rm(base, { recursive: true, force: true });
    },
  };
};

export function rustLspFactory(binary: string): LspHostFactory {
  return async (fixture, withServer) => {
    const { root, base } = await materialize(fixture);
    const realRoot = await realpath(root);
    const remote = await spawnToolHost(
      binary,
      [
        '--root',
        realRoot,
        '--mode',
        'acceptEdits',
        '--no-prompt',
        ...PROTECT.flatMap((glob) => ['--protect', glob]),
        ...(withServer ? ['--lsp-server', typescriptSpecJson()] : []),
      ],
      { env: env() },
    );
    return {
      hello: remote.hello,
      call: (tool, input, timeoutMs) =>
        remote.call({ id: nextId(), tool, input, ...(timeoutMs === undefined ? {} : { timeoutMs }) }),
      root: realRoot,
      cleanup: async () => {
        remote.close();
        // The host stops its servers when its input ends; give it the moment it needs before the folder goes.
        await new Promise((resolve) => setTimeout(resolve, 800));
        await rm(base, { recursive: true, force: true });
      },
    };
  };
}

export function lspHosts(): [string, LspHostFactory][] {
  const binary = process.env['TOOL_HOST_RUST_BIN'];
  return [
    ['node host', nodeLspFactory],
    ['node host over the wire', nodeWireLspFactory],
    ...(binary === undefined || binary === '' || process.platform === 'win32'
      ? []
      : ([['rust host', rustLspFactory(binary)]] as [string, LspHostFactory][])),
  ];
}
