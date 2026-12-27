/**
 * The conformance checks, in run order (docs/recipes/verify-your-backend.md says what each proves and how to fix a
 * failure). Each group reads the API contract (src/api/contract) — never a list of its own — so a new endpoint is
 * checked the day it is added.
 */
import { randomUUID } from 'node:crypto';
import {
  ENDPOINTS,
  MAX_PAGE_LIMIT,
  type CursorPage,
  type EndpointId,
  type RequestEndpointId,
  type StreamLifecycleEvent,
  type StreamOutcome,
  type UploadProgress,
} from '../../src/api/contract/index.ts';
import { realtimeUrl } from '../../src/api/worker/realtime-socket.ts';
import { realtimeServerFrameSchema } from '../../src/api/worker/http/realtime.ts';
import { apiErrorSchema } from '../../src/api/worker/schemas.ts';
import { DEFAULT_QUERY, PROBES } from './probes/index.ts';
import type { ProbeWrite } from './probes/types.ts';
import { expect, Expectation, MISSING_ID, NotApplicable, within, type Kit } from './kit.ts';

interface Params {
  path?: Record<string, string>;
  query?: Record<string, unknown>;
  body?: unknown;
}

const ctx = (kit: Kit) => ({ signal: AbortSignal.timeout(kit.timeoutMs) });

const isPathParam = (segment: string) => segment.startsWith(':');
const paramNames = (path: string): string[] =>
  path
    .split('/')
    .filter(isPathParam)
    .map((segment) => segment.slice(1));

const HINT = {
  envelope:
    'Answer every non-2xx with `{ "error": { "code", "message", "retryable", "requestId" } }` (docs/api-contract.md › Errors).',
  schema: 'The body must match the contract type (src/api/contract) — the detail lists the failing field paths.',
  notFound: 'An unknown id must answer 404 with the envelope coded `not_found`.',
  pages:
    'Cursor pages: docs/api-contract.md › Pagination (newest page without a cursor, opaque cursors, both directions).',
  token:
    'Every request carries the launch token as `Authorization: Bearer`; a wrong or missing one answers 401 (docs/architecture/local-mode.md › The guard).',
  noRefresh:
    'There is no sign-in and nothing to refresh (L.13): /v1/auth/refresh must not exist. Remove the route (and any token issue).',
  stream: 'docs/api-contract.md › Streaming (SSE): event order, `text/event-stream`, one JSON StreamEvent per `data`.',
  uploads: 'docs/api-contract.md › Uploads: create → PUT chunks in order → complete; DELETE cancels.',
  realtime: 'docs/api-contract.md › Realtime: hello → ready, ping → pong, a refused token closes with 4401.',
} as const;

/** First item of whatever list an answer holds (a page's `data`, an array, or the first array field). */
function firstItem(result: unknown): Record<string, unknown> | undefined {
  const pick = (list: unknown): Record<string, unknown> | undefined =>
    Array.isArray(list) && typeof list[0] === 'object' && list[0] !== null
      ? (list[0] as Record<string, unknown>)
      : undefined;
  if (Array.isArray(result)) return pick(result);
  if (typeof result !== 'object' || result === null) return undefined;
  const record = result as Record<string, unknown>;
  if (Array.isArray(record['data'])) return pick(record['data']);
  for (const value of Object.values(record)) {
    const item = pick(value);
    if (item) return item;
  }
  return undefined;
}

function isCursorPage(result: unknown): result is CursorPage<{ readonly id?: unknown }> {
  return (
    typeof result === 'object' &&
    result !== null &&
    Array.isArray((result as { data?: unknown }).data) &&
    'prevCursor' in result &&
    'nextCursor' in result
  );
}

const idsOf = (page: CursorPage<unknown>): string[] =>
  page.data.map((item) => {
    const id = (item as { readonly id?: unknown }).id;
    return typeof id === 'string' || typeof id === 'number' ? String(id) : JSON.stringify(item);
  });

/** State shared between groups: what discovery found. */
export class Discovery {
  readonly values = new Map<string, string>();
  readonly answers = new Map<EndpointId, unknown>();
  /** GET endpoints that answered a CursorPage, with the path they were read at. */
  readonly pages = new Map<EndpointId, Record<string, string>>();

  constructor(fixtures: Readonly<Record<string, string>> = {}) {
    for (const [key, value] of Object.entries(fixtures)) this.values.set(key, value);
  }
}

function getEndpoints(): RequestEndpointId[] {
  return (Object.keys(ENDPOINTS) as EndpointId[]).filter(
    (id) => ENDPOINTS[id].method === 'GET' && ENDPOINTS[id].kind === 'request',
  ) as RequestEndpointId[];
}

function probeQuery(id: EndpointId): Record<string, unknown> {
  return { ...(PROBES[id]?.query?.() ?? DEFAULT_QUERY) };
}

/** The collection GET a path parameter's value comes from (`/v1/a/:aId/b/:bId` → `bId` from `/v1/a/:aId/b`). */
function collectionOf(path: string, name: string): RequestEndpointId | undefined {
  const index = path.indexOf(`/:${name}`);
  const collection = path.slice(0, index);
  return getEndpoints().find((id) => ENDPOINTS[id].path === collection);
}

/**
 * The key a discovered id is kept under: its collection's path with the name (`/v1/projects projectId`), so two
 * families that name a parameter alike (`/v1/projects/:projectId`, `/v1/code/projects/:projectId`) never share an
 * id. A `--fixtures` value is kept under the bare name and applies everywhere.
 */
function familyKey(path: string, name: string): string {
  const collection = collectionOf(path, name);
  return collection === undefined ? name : `${ENDPOINTS[collection].path} ${name}`;
}

/** A path parameter's value: the fixture, else what discovery found for this path family. */
function knownValue(discovery: Discovery, path: string, name: string): string | undefined {
  return discovery.values.get(name) ?? discovery.values.get(familyKey(path, name));
}

/** Resolves an endpoint's path parameters by reading the collections above it (cached), or throws NotApplicable. */
async function resolvePath(kit: Kit, discovery: Discovery, path: string): Promise<Record<string, string>> {
  const resolved: Record<string, string> = {};
  for (const name of paramNames(path)) {
    const known = knownValue(discovery, path, name);
    if (known !== undefined) {
      resolved[name] = known;
      continue;
    }
    const collection = collectionOf(path, name);
    if (collection === undefined) {
      throw new NotApplicable(`no collection lists \`${name}\`: pass it with --fixtures ({ "${name}": "…" })`);
    }
    let answer = discovery.answers.get(collection);
    if (answer === undefined) {
      answer = await kit.backend.request(
        collection,
        { path: { ...resolved }, query: probeQuery(collection) },
        ctx(kit),
      );
      discovery.answers.set(collection, answer);
    }
    const item = firstItem(answer);
    const singular = name.replace(/Id$/, '');
    const value = item?.[name] ?? item?.['id'] ?? item?.[singular];
    if (typeof value !== 'string' && typeof value !== 'number') {
      throw new NotApplicable(`${ENDPOINTS[collection].path} listed nothing to read \`${name}\` from (--fixtures)`);
    }
    resolved[name] = String(value);
    // A parent's id is reused only for this path family; a nested collection is read per parent.
    if (paramNames(path).indexOf(name) === 0) discovery.values.set(familyKey(path, name), String(value));
  }
  return resolved;
}

function describeEnvelope(result: { readonly status: number; readonly body: unknown }): string {
  const parsed = apiErrorSchema.safeParse(result.body);
  return parsed.success
    ? `${String(result.status)} ${parsed.data.error.code}`
    : `${String(result.status)} without the error envelope`;
}

function expectEnvelope(
  result: { readonly status: number; readonly body: unknown },
  codes: readonly string[],
  what: string,
): string {
  const parsed = apiErrorSchema.safeParse(result.body);
  expect(result.status >= 400, `${what}: answered ${String(result.status)}, expected an error`, HINT.envelope);
  expect(parsed.success, `${what}: ${String(result.status)} without the error envelope`, HINT.envelope);
  expect(
    codes.includes(parsed.data.error.code),
    `${what}: code \`${parsed.data.error.code}\`, expected ${codes.map((code) => `\`${code}\``).join(' or ')}`,
    HINT.envelope,
  );
  expect(
    parsed.data.error.requestId !== '',
    `${what}: the envelope's requestId is empty`,
    'Give every error a request id (also in the `x-request-id` header): support needs it.',
  );
  return describeEnvelope(result);
}

// ── connect ─────────────────────────────────────────────────────────────────────────────────────────

export async function connect(kit: Kit): Promise<boolean> {
  const status = await kit.check(
    'connect',
    'the server answers, and an unknown route is a 404 with the error envelope',
    async () => {
      let result;
      try {
        result = await kit.raw('getServiceStatus', {}, { auth: false });
      } catch (error) {
        throw new Expectation(
          `cannot reach ${kit.options.baseUrl}: ${error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message) : String(error)}`,
          'Check --url (scheme, host, port, path prefix) and that the server is running.',
        );
      }
      const url = new URL(`${kit.options.baseUrl.replace(/\/+$/, '')}/v1/conformance-kit/no-such-route`);
      const response = await kit.fetch(url, { headers: { accept: 'application/json' } });
      const body: unknown = await response.json().catch(() => null);
      return `GET /v1/status ${String(result.status)}; ${expectEnvelope({ status: response.status, body }, ['not_found'], 'GET /v1/conformance-kit/no-such-route')}`;
    },
  );
  return status === 'pass';
}

// ── auth ────────────────────────────────────────────────────────────────────────────────────────────

export async function authChecks(kit: Kit): Promise<void> {
  await kit.check(
    'auth',
    'an invalid access token is refused with 401 unauthorized',
    async () => {
      const result = await kit.raw('getSettings', {}, { auth: 'conformance-kit-invalid-token' });
      return expectEnvelope(result, ['unauthorized'], 'GET /v1/settings with an invalid bearer token');
    },
    { endpoint: 'getSettings', hint: HINT.token },
  );
  await kit.check(
    'auth',
    'there is no token refresh: POST /v1/auth/refresh is 404 not_found',
    async () => {
      // Not a contract endpoint any more, so outside kit.raw: the stale path an old client would call.
      const url = new URL(`${kit.options.baseUrl.replace(/\/+$/, '')}/v1/auth/refresh`);
      const response = await kit.fetch(url, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken: 'conformance-kit-stale-refresh' }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (response.status < 400) {
        throw new Expectation(
          `POST /v1/auth/refresh answered ${String(response.status)}: a token refresh is still served`,
          HINT.noRefresh,
        );
      }
      return expectEnvelope(
        { status: response.status, body },
        ['not_found'],
        'POST /v1/auth/refresh (a stale refresh path)',
      );
    },
    { hint: HINT.noRefresh },
  );
  await kit.check(
    'auth',
    'signed-out requests to a signed-in endpoint',
    async () => {
      const result = await kit.raw('getSettings', {}, { auth: false });
      if (result.status < 400)
        throw new NotApplicable('the server serves GET /v1/settings signed out (auth mode `none`)');
      return expectEnvelope(result, ['unauthorized'], 'GET /v1/settings without a token');
    },
    { endpoint: 'getSettings' },
  );
}

// ── contract: every GET, validated ─────────────────────────────────────────────────────────────────

export async function contract(kit: Kit, discovery: Discovery): Promise<void> {
  for (const id of getEndpoints()) {
    const row = ENDPOINTS[id];
    await kit.check(
      'contract',
      `GET ${row.path} answers its contract type`,
      async () => {
        const skip = PROBES[id]?.skip;
        if (skip !== undefined) throw new NotApplicable(skip);
        const path = await resolvePath(kit, discovery, row.path);
        const params: Params = { query: probeQuery(id), ...(Object.keys(path).length === 0 ? {} : { path }) };
        const answer: unknown = await kit.backend.request(id, params, ctx(kit));
        discovery.answers.set(id, answer);
        if (isCursorPage(answer)) discovery.pages.set(id, path);
        if (isCursorPage(answer)) return `a page of ${String(answer.data.length)}`;
        return Array.isArray(answer) ? `${String(answer.length)} items` : answer === null ? 'null' : 'valid';
      },
      { endpoint: id, hint: HINT.schema },
    );
  }
}

// ── errors: unknown ids, and every non-GET route exists ────────────────────────────────────────────

export async function errors(kit: Kit, discovery: Discovery): Promise<void> {
  for (const id of Object.keys(ENDPOINTS) as EndpointId[]) {
    const row = ENDPOINTS[id];
    const names = paramNames(row.path);
    if (names.length === 0 || id === 'realtime') continue;
    const method = row.method;
    await kit.check(
      'errors',
      `${method} ${row.path} with an unknown id answers the error envelope`,
      async () => {
        const skip = PROBES[id]?.skip;
        if (skip !== undefined && method === 'GET') throw new NotApplicable(skip);
        // Parents that exist (when discovery found them), the last id unknown: the route itself must exist.
        const path: Record<string, string> = {};
        for (const name of names) path[name] = knownValue(discovery, row.path, name) ?? MISSING_ID;
        path[names.at(-1) ?? ''] = MISSING_ID;
        const body =
          row.kind === 'stream'
            ? { clientMessageId: randomUUID(), assistantClientMessageId: randomUUID(), content: 'conformance' }
            : method === 'GET' || method === 'DELETE'
              ? undefined
              : {};
        const result = await kit.raw(
          id,
          { path, ...(method === 'GET' ? { query: probeQuery(id) } : {}), ...(body === undefined ? {} : { body }) },
          id === 'uploadChunk' ? { bytes: new Uint8Array(1) } : {},
        );
        if (method === 'DELETE' && result.status >= 200 && result.status < 300)
          return `${String(result.status)} (idempotent delete)`;
        const codes = method === 'GET' ? ['not_found'] : ['not_found', 'validation', 'conflict', 'forbidden'];
        return expectEnvelope(result, codes, `${method} ${row.path}`);
      },
      { endpoint: id, hint: HINT.notFound },
    );
  }
}

/** Every error answer the run saw carried the envelope (run last). */
export async function envelopeAudit(kit: Kit): Promise<void> {
  await kit.check('errors', 'every error answer of the run carried the error envelope', () => {
    const errorsSeen = kit.exchanges.filter((exchange) => exchange.envelope !== undefined);
    const bad = errorsSeen.filter((exchange) => exchange.envelope?.ok !== true);
    expect(
      bad.length === 0,
      `${String(bad.length)} of ${String(errorsSeen.length)} error answers had no envelope: ${bad
        .slice(0, 5)
        .map((exchange) => `${exchange.method} ${exchange.path} ${String(exchange.status)}`)
        .join(', ')}`,
      HINT.envelope,
    );
    return Promise.resolve(`${String(errorsSeen.length)} error answers, all with the envelope`);
  });
}

// ── pagination ──────────────────────────────────────────────────────────────────────────────────────

export async function pagination(kit: Kit, discovery: Discovery): Promise<void> {
  for (const [id, path] of discovery.pages) {
    const row = ENDPOINTS[id];
    const base = { ...probeQuery(id) };
    delete base['limit'];
    const read = (query: Record<string, unknown>) =>
      kit.backend.request(id as RequestEndpointId, { path, query: { ...base, ...query } }, ctx(kit)) as Promise<
        CursorPage<unknown>
      >;
    await kit.check(
      'pagination',
      `GET ${row.path}: limit, cursors in both directions, the clamp`,
      async () => {
        const one = await read({ limit: 1 });
        expect(one.data.length <= 1, `limit=1 answered ${String(one.data.length)} items`, HINT.pages);
        const newest = await read({ limit: 2 });
        let walk = 'one page';
        if (newest.prevCursor !== null) {
          const older = await read({ limit: 2, before: newest.prevCursor });
          const overlap = idsOf(older).filter((item) => idsOf(newest).includes(item));
          expect(overlap.length === 0, `the older page repeats ${overlap.join(', ')}`, HINT.pages);
          expect(older.nextCursor !== null, 'the older page has no nextCursor although newer items exist', HINT.pages);
          const back = await read({ limit: 2, after: older.nextCursor });
          expect(
            JSON.stringify(idsOf(back)) === JSON.stringify(idsOf(newest)),
            `after=<older.nextCursor> answered [${idsOf(back).join(', ')}], not the newest page [${idsOf(newest).join(', ')}]`,
            HINT.pages,
          );
          walk = 'newest → older → back to the newest';
        } else {
          expect(newest.nextCursor === null, 'the newest page has a nextCursor', HINT.pages);
        }
        const clamped = await read({ limit: MAX_PAGE_LIMIT * 10 });
        expect(
          clamped.data.length <= MAX_PAGE_LIMIT,
          `limit=${String(MAX_PAGE_LIMIT * 10)} answered ${String(clamped.data.length)} items (max ${String(MAX_PAGE_LIMIT)})`,
          HINT.pages,
        );
        return walk;
      },
      { endpoint: id, hint: HINT.pages },
    );
    await kit.check(
      'pagination',
      `GET ${row.path}: invalid page queries are \`validation\``,
      async () => {
        const raw = (query: Record<string, unknown>) => kit.raw(id, { path, query: { ...base, ...query } });
        const seen = [
          expectEnvelope(await raw({ limit: 0 }), ['validation'], 'limit=0'),
          expectEnvelope(
            await raw({ limit: 2, before: 'conformance~not~a~cursor' }),
            ['validation'],
            'a malformed cursor',
          ),
        ];
        const first = discovery.answers.get(id);
        const cursor = isCursorPage(first) ? (first.prevCursor ?? first.nextCursor) : null;
        if (cursor !== null) {
          seen.push(
            expectEnvelope(
              await raw({ limit: 2, before: cursor, after: cursor }),
              ['validation'],
              'before and after together',
            ),
          );
        }
        return seen.join('; ');
      },
      { endpoint: id, hint: HINT.pages },
    );
  }
}

// ── generic writes ──────────────────────────────────────────────────────────────────────────────────

export async function writes(kit: Kit, discovery: Discovery): Promise<void> {
  for (const [id, probe] of Object.entries(PROBES) as [EndpointId, (typeof PROBES)[EndpointId]][]) {
    if (probe?.write === undefined) continue;
    const row = ENDPOINTS[id];
    const variants = [
      { label: '', write: probe.write },
      ...(probe.write.also ?? []).map((write) => ({ label: ` (${write.name})`, write })),
    ];
    for (const { label, write } of variants) await writeCheck(kit, discovery, id, row, label, write);
  }
}

async function writeCheck(
  kit: Kit,
  discovery: Discovery,
  id: EndpointId,
  row: (typeof ENDPOINTS)[EndpointId],
  label: string,
  write: ProbeWrite,
): Promise<void> {
  await kit.check(
    'contract',
    `${row.method} ${row.path} (a write${label}) answers its contract type`,
    async () => {
      if (!kit.options.writes) throw new NotApplicable('a write: run with --writes against a test server');
      // A write under a resource (`/v1/code/projects/:projectId/file`) goes to the one discovery read first.
      const path = paramNames(row.path).length === 0 ? {} : await resolvePath(kit, discovery, row.path);
      const result = await kit.backend.request(
        id as RequestEndpointId,
        { body: write.body(), ...(Object.keys(path).length === 0 ? {} : { path }) },
        ctx(kit),
      );
      if (write.cleanup !== undefined) {
        await kit.backend.request(
          write.cleanup.endpoint as RequestEndpointId,
          { path: write.cleanup.path(result) },
          ctx(kit),
        );
        kit.touch(write.cleanup.endpoint, 'pass');
        return `created, then removed (${ENDPOINTS[write.cleanup.endpoint].method} ${ENDPOINTS[write.cleanup.endpoint].path})`;
      }
      return 'valid';
    },
    { endpoint: id, hint: HINT.schema },
  );
}

// ── streams ─────────────────────────────────────────────────────────────────────────────────────────

interface StreamRun {
  readonly outcome: StreamOutcome;
  readonly events: readonly StreamLifecycleEvent['type'][];
  readonly userMessageId: string | null;
}

async function runStream(
  kit: Kit,
  request:
    | { kind: 'send'; conversationId: string }
    | { kind: 'regenerate' | 'edit'; conversationId: string; messageId: string },
  onCreated?: (streamId: string) => void,
): Promise<StreamRun> {
  const streamId = randomUUID();
  const events: StreamLifecycleEvent['type'][] = [];
  let userMessageId: string | null = null;
  const body =
    request.kind === 'regenerate'
      ? { assistantClientMessageId: randomUUID() }
      : request.kind === 'edit'
        ? {
            clientMessageId: randomUUID(),
            assistantClientMessageId: randomUUID(),
            content: 'Conformance check, edited.',
          }
        : {
            clientMessageId: randomUUID(),
            assistantClientMessageId: randomUUID(),
            content: 'Conformance check: reply with anything.',
          };
  const outcome = await within(
    kit.backend.startStream({ ...request, request: body, streamId } as never, {
      signal: AbortSignal.timeout(kit.timeoutMs * 4),
      onEvent: (event) => {
        events.push(event.type);
        if (event.type === 'message.accepted') userMessageId = event.message.id;
        if (event.type === 'message.created') onCreated?.(streamId);
      },
    }),
    kit.timeoutMs * 4,
    `${request.kind} stream`,
  );
  return { outcome, events, userMessageId };
}

export async function streams(kit: Kit): Promise<void> {
  let conversationId = null as string | null;
  const needWrites = () => {
    if (!kit.options.writes) throw new NotApplicable('creates a conversation: run with --writes against a test server');
  };
  let assistantId = null as string | null;
  let userId = null as string | null;
  await kit.check(
    'streams',
    'send: `text/event-stream`, accepted → created → deltas → completed, all valid',
    async () => {
      needWrites();
      const created = await kit.backend.request('createConversation', { body: { title: 'Conformance kit' } }, ctx(kit));
      kit.touch('createConversation', 'pass');
      conversationId = created.id;
      const before = kit.deltas.length;
      const run = await runStream(kit, { kind: 'send', conversationId });
      if (run.outcome.kind === 'error')
        throw new Expectation(
          `the stream ended with ${run.outcome.error.code}: ${run.outcome.error.message}`,
          HINT.stream,
        );
      expect(run.outcome.kind === 'completed', `ended ${run.outcome.kind}, expected completed`, HINT.stream);
      expect(
        run.events[0] === 'message.accepted',
        `first event ${String(run.events[0])}, expected message.accepted (send)`,
        HINT.stream,
      );
      assistantId = run.outcome.message.id;
      userId = run.userMessageId;
      const deltas = kit.deltas.slice(before).filter((message) => message.type === 'stream.append').length;
      return `${run.events.join(' → ')} (${String(deltas)} deltas)`;
    },
    { endpoint: 'sendMessage', hint: HINT.stream },
  );
  await kit.check(
    'streams',
    'regenerate: a new version of the reply, streamed',
    async () => {
      needWrites();
      if (conversationId === null || assistantId === null) throw new NotApplicable('needs the send check');
      const run = await runStream(kit, { kind: 'regenerate', conversationId, messageId: assistantId });
      if (run.outcome.kind === 'error')
        throw new Expectation(`ended with ${run.outcome.error.code}: ${run.outcome.error.message}`, HINT.stream);
      return run.events.join(' → ');
    },
    { endpoint: 'regenerateMessage', hint: HINT.stream },
  );
  await kit.check(
    'streams',
    'edit: the edited message is accepted and answered',
    async () => {
      needWrites();
      if (conversationId === null || userId === null) throw new NotApplicable('needs the send check');
      const run = await runStream(kit, { kind: 'edit', conversationId, messageId: userId });
      if (run.outcome.kind === 'error')
        throw new Expectation(`ended with ${run.outcome.error.code}: ${run.outcome.error.message}`, HINT.stream);
      return run.events.join(' → ');
    },
    { endpoint: 'editMessage', hint: HINT.stream },
  );
  await kit.check(
    'streams',
    'cancel after `message.created` ends the stream with `message.stopped`',
    async () => {
      needWrites();
      if (conversationId === null) throw new NotApplicable('needs the send check');
      const cancelled: Promise<null>[] = [];
      const run = await runStream(kit, { kind: 'send', conversationId }, (streamId) => {
        cancelled.push(kit.backend.cancelStream(streamId, ctx(kit)).catch(() => null));
      });
      await Promise.all(cancelled);
      if (run.outcome.kind === 'error' && run.outcome.error.code === 'conflict') {
        throw new NotApplicable('the reply finished before the cancel arrived (a short reply): nothing to stop');
      }
      expect(
        run.outcome.kind === 'stopped',
        `ended ${run.outcome.kind}${run.outcome.kind === 'error' ? ` (${run.outcome.error.code})` : ''}, expected stopped`,
        HINT.stream,
      );
      return run.events.join(' → ');
    },
    { endpoint: 'cancelMessage', hint: HINT.stream },
  );
  if (conversationId !== null) {
    await kit.check(
      'streams',
      'clean up: the test conversation is deleted',
      async () => {
        await kit.backend.request('deleteConversation', { path: { conversationId: conversationId ?? '' } }, ctx(kit));
        return undefined;
      },
      { endpoint: 'deleteConversation' },
    );
  }
}

// ── uploads ─────────────────────────────────────────────────────────────────────────────────────────

export async function uploads(kit: Kit): Promise<void> {
  let chunkSize = 0;
  await kit.check(
    'uploads',
    'create, then cancel with DELETE',
    async () => {
      if (!kit.options.writes) throw new NotApplicable('uploads a file: run with --writes against a test server');
      const created = await kit.raw('createUpload', {
        body: { name: 'conformance.bin', mimeType: 'application/octet-stream', sizeBytes: 3 },
      });
      expect(
        created.status === 200 || created.status === 201,
        `POST /v1/uploads answered ${describeEnvelope(created)}`,
        HINT.uploads,
      );
      const session = created.body as { readonly uploadId?: unknown; readonly chunkSizeBytes?: unknown };
      expect(
        typeof session.uploadId === 'string' &&
          typeof session.chunkSizeBytes === 'number' &&
          session.chunkSizeBytes > 0,
        'POST /v1/uploads did not answer { uploadId, chunkSizeBytes }',
        HINT.uploads,
      );
      chunkSize = session.chunkSizeBytes;
      const cancelled = await kit.raw('cancelUpload', { path: { uploadId: session.uploadId } });
      expect(
        cancelled.status < 300,
        `DELETE /v1/uploads/:uploadId answered ${describeEnvelope(cancelled)}`,
        HINT.uploads,
      );
      return `chunk size ${String(chunkSize)} bytes`;
    },
    { endpoint: 'createUpload', hint: HINT.uploads },
  );
  kit.touch('cancelUpload', kit.results.at(-1)?.status ?? 'skip');
  await kit.check(
    'uploads',
    'a three-chunk upload: progress per chunk, then the Attachment',
    async () => {
      if (!kit.options.writes) throw new NotApplicable('uploads a file: run with --writes against a test server');
      if (chunkSize === 0) throw new NotApplicable('needs the create check');
      const chunks = chunkSize > 4 * 1024 * 1024 ? 2 : 3;
      const size = chunkSize * (chunks - 1) + 17;
      const bytes = new Uint8Array(size).map((_value, index) => index % 251);
      const progress: UploadProgress[] = [];
      const outcome = await within(
        kit.backend.startUpload(
          {
            uploadId: randomUUID(),
            file: new Blob([bytes], { type: 'application/octet-stream' }),
            name: 'conformance.bin',
            mimeType: 'application/octet-stream',
          },
          { signal: AbortSignal.timeout(kit.timeoutMs * 4), onProgress: (event) => progress.push(event) },
        ),
        kit.timeoutMs * 4,
        'upload',
      );
      if (outcome.kind === 'error')
        throw new Expectation(`the upload failed: ${outcome.error.code}: ${outcome.error.message}`, HINT.uploads);
      expect(outcome.kind === 'completed', `the upload ended ${outcome.kind}`, HINT.uploads);
      expect(
        progress.length === chunks,
        `${String(progress.length)} progress steps for ${String(chunks)} chunks`,
        HINT.uploads,
      );
      expect(
        outcome.attachment.sizeBytes === size,
        `the Attachment says ${String(outcome.attachment.sizeBytes)} bytes, ${String(size)} were sent`,
        HINT.uploads,
      );
      return `${String(size)} bytes in ${String(chunks)} chunks → attachment ${outcome.attachment.id}`;
    },
    { endpoint: 'uploadChunk', hint: HINT.uploads },
  );
  const last = kit.results.at(-1)?.status ?? 'skip';
  kit.touch('completeUpload', last);
}

// ── realtime ────────────────────────────────────────────────────────────────────────────────────────

interface Socket {
  readonly frames: unknown[];
  readonly invalid: string[];
  next(kind: string, ms: number): Promise<unknown>;
  closed: Promise<number>;
  send(frame: unknown): void;
  close(): void;
}

function openSocket(url: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const frames: unknown[] = [];
    const invalid: string[] = [];
    const waiters: { kind: string; resolve: (frame: unknown) => void }[] = [];
    let closeCode: (code: number) => void = () => undefined;
    const closed = new Promise<number>((done) => {
      closeCode = done;
    });
    ws.addEventListener('message', (event) => {
      let json: unknown;
      try {
        json = JSON.parse(String(event.data));
      } catch {
        invalid.push('not JSON');
        return;
      }
      const parsed = realtimeServerFrameSchema.safeParse(json);
      if (!parsed.success) {
        invalid.push(parsed.error.issues.map((issue) => issue.path.join('.')).join(','));
        return;
      }
      frames.push(parsed.data);
      const index = waiters.findIndex((waiter) => waiter.kind === parsed.data.kind);
      if (index >= 0) waiters.splice(index, 1)[0]?.resolve(parsed.data);
    });
    ws.addEventListener('close', (event) => {
      closeCode(event.code);
    });
    ws.addEventListener('error', () => {
      reject(new Expectation(`the WebSocket to ${url} failed to open`, HINT.realtime));
    });
    ws.addEventListener('open', () => {
      resolve({
        frames,
        invalid,
        closed,
        next: (kind, ms) => {
          const seen = frames.find((frame) => (frame as { kind: string }).kind === kind);
          if (seen !== undefined) return Promise.resolve(seen);
          return within(new Promise((done) => waiters.push({ kind, resolve: done })), ms, `waiting for \`${kind}\``);
        },
        send: (frame) => {
          ws.send(JSON.stringify(frame));
        },
        close: () => {
          ws.close();
        },
      });
    });
  });
}

export async function realtime(kit: Kit): Promise<void> {
  const url = realtimeUrl(kit.options.baseUrl, ENDPOINTS.realtime.path);
  const wait = Math.min(kit.timeoutMs, 10_000);
  await kit.check(
    'realtime',
    'hello → ready, ping → pong; every frame valid',
    async () => {
      const socket = await openSocket(url);
      try {
        socket.send({ kind: 'hello', token: kit.bearer, cursor: null });
        const ready = await Promise.race([
          socket.next('ready', wait),
          socket.closed.then((code) => {
            throw new Expectation(
              `closed with ${String(code)} instead of ready${code === 4401 ? ' (token refused: pass the launch token with --token)' : ''}`,
              HINT.realtime,
            );
          }),
        ]);
        socket.send({ kind: 'ping' });
        await socket.next('pong', wait);
        expect(socket.invalid.length === 0, `invalid frames: ${socket.invalid.join('; ')}`, HINT.realtime);
        return `ready (cursor ${JSON.stringify((ready as { cursor: unknown }).cursor)}), pong; ${String(socket.frames.length)} valid frames`;
      } finally {
        socket.close();
      }
    },
    { endpoint: 'realtime', hint: HINT.realtime },
  );
  await kit.check(
    'realtime',
    'resume from an unknown cursor: `resync` (or `ready`)',
    async () => {
      const socket = await openSocket(url);
      try {
        socket.send({ kind: 'hello', token: kit.bearer, cursor: 'conformance-kit-stale-cursor' });
        const frame = await within(
          Promise.race([socket.next('resync', wait), socket.next('ready', wait)]),
          wait,
          'the answer to a stale cursor',
        );
        return `answered \`${(frame as { kind: string }).kind}\``;
      } finally {
        socket.close();
      }
    },
    { endpoint: 'realtime', hint: HINT.realtime },
  );
  await kit.check(
    'realtime',
    'a refused token closes the socket with 4401',
    async () => {
      const socket = await openSocket(url);
      socket.send({ kind: 'hello', token: 'conformance-kit-invalid-token', cursor: null });
      const code = await within(socket.closed, wait, 'the close after a refused token');
      expect(code === 4401, `closed with ${String(code)}, expected 4401`, HINT.realtime);
      return 'closed 4401';
    },
    { endpoint: 'realtime', hint: HINT.realtime },
  );
}
