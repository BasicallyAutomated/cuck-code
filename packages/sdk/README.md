# @cuckcode/sdk

A typed client for this app's API, for the CLI, scripts and third parties. It is built on the app's own contract
(`src/api/contract`): every endpoint is a typed method with the same name and arguments as in the app, every answer
is validated by the same zod schemas, and the streaming, realtime and auth rules are the ones in
[docs/api-contract.md](../../docs/api-contract.md). The app itself keeps its worker-based client.

- **Transports:** `httpTransport` (fetch + SSE + the realtime WebSocket; Node 24 and browsers) and `mockTransport`
  (the whole mock backend in process: the coding workspace and the mock agent included).
- **The engine's launch token:** the app runs locally, with no accounts (docs/architecture/local-mode.md). The
  engine on loopback answers only requests carrying its per-launch `LOCAL_TOKEN`, which it writes to the app
  folder's 0600 attach file (`engine.attach.json`). Pass it as `token`; it is the bearer of every request and of the
  realtime hello, and it is never logged. There is no sign-in and nothing to refresh: a restarted engine has a new
  token, read from the attach file again.
- **Remote model, local tools:** `runAgentTurn` streams an agent's reply and runs each `tool.request` on a local tool
  host (`@cuckcode/tool-host`), posting the results back. The local host enforces the security model.

The package ships TypeScript sources (Node 24 runs them as they are); bundle it for other runtimes.

## Call the API

```ts
import { readFileSync } from 'node:fs';
import { createClient, httpTransport } from '@cuckcode/sdk';

// The engine's attach file in the app folder: { port, token, pid, instance, version, modules }.
const attach = JSON.parse(readFileSync(`${appFolder}/engine.attach.json`, 'utf8'));
const client = createClient(
  await httpTransport({
    baseUrl: `http://127.0.0.1:${attach.port}`,
    token: attach.token,
    logger: (line) => console.error(line), // "GET /v1/code/projects?limit=[redacted] → 200 (84 ms)"
  }),
);

const projects = await client.api.listCodeProjects({ limit: 20 });
const file = await client.api.readCodeFile(projects.data[0].id, { path: 'README.md' });
```

Failures reject with `SdkError`; `error.body.code` is one of the contract's codes (`not_found`, `conflict`, …).

## An agent turn with local tools

```ts
import { createClient, httpTransport, runAgentTurn } from '@cuckcode/sdk';
import { createNodeToolHost } from '@cuckcode/tool-host/node';

const host = await createNodeToolHost({
  root: process.cwd(), // the folder the agent may touch, and nothing else
  permissions: { mode: 'ask', ask: async (request) => askTheUser(request) }, // allow_once | allow_session | deny
  tests: { command: 'pnpm test' },
});
const session = await client.api.startCodeSession(projectId, { toolHost: 'client' });

const outcome = await runAgentTurn(client, {
  sessionId: session.id,
  content: 'fix the failing test',
  toolHost: host,
  onText: (delta) => process.stdout.write(delta),
  onEvent: (event) => {
    if (event.type === 'message.part') render(event.part); // plan, file_edit, command, test_run, …
  },
});
```

## Try it without a server

```ts
import { createClient, mockTransport } from '@cuckcode/sdk';

const client = createClient(mockTransport({ latencyScale: 1 })); // the app's mock backend, in process
const [project] = (await client.api.listCodeProjects({ limit: 1 })).data; // "tiny-math", with a failing test
```

## Realtime

```ts
const off = client.subscribe((event) => {
  if (event.type === 'code.output') process.stdout.write(event.data); // terminals, commands, test runs
});
client.sendCodeAction({ type: 'code.terminal.input', projectId, terminalId, data: 'ls\r' });
```

Tests: `packages/sdk/test`. Architecture: [docs/coding-architecture.md](../../docs/coding-architecture.md).

## The hub link (`@cuckcode/sdk/hub`)

What a hub's plugin needs to pair with a hub and talk to it: the wire types, the version rule and the app-link client.
It imports nothing outside `src/hub`, so it is the part of this package that is published on its own: the private
registry's `@cuckcode/sdk` holds `./hub` only, built to JavaScript and declarations (`dist/hub`, by `prepack`), so plain
Node imports it. The rest of this package is built on the app's source tree and stays in the workspace. The app's half
and the rules of the link (hub API 2): [docs/architecture/app-link.md](../../docs/architecture/app-link.md). The 1.x
`createHubClient` of the server-mode link was removed (it is kept on `archive/server-mode`); the version rule
(`hubCompatibility`, `hubSupports`, `HUB_API_VERSION`) and the app-link client (`app-link/`) are what remain.

```ts
import { hubCompatibility, hubSupports, HUB_API_VERSION } from '@cuckcode/sdk/hub';
```

The server calls the plugin back at `hub.apiBase` + `HUB_PLUGIN_PATHS`: `GET /health` answers `HubHealth`, and
`POST /outbox` takes a `HubOutboxDelivery` and answers the ids it now holds (`HubOutboxReceipt`), storing each id once.
