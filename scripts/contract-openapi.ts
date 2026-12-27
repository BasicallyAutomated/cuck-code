/**
 * contract:openapi — writes docs/openapi.json, an OpenAPI 3.1 description of the API contract, derived from the
 * sources of truth (nothing in it is typed by hand):
 *  - the endpoint table (`ENDPOINTS` in src/api/contract/endpoints.ts): method, path, kind, anonymous;
 *  - the contract files (src/api/contract/<feature>.ts, read as TypeScript syntax): which feature declares the
 *    endpoint (its tag) and the type names in `.query<Q>()`, `.body<B>()`, `.returns<R>()` / `.internal<R>()`;
 *  - the zod schemas of the HTTP fragments (src/api/worker/http/*.ts, src/api/worker/schemas.ts): every exported
 *    `<name>Schema` becomes the component `<Name>` (zod's toJSONSchema), and the routes (`loadHttpRoutes`, every
 *    fragment of src/api/worker/http/routes.ts) say which schema a request endpoint answers.
 * A request body or result is a `$ref` when a schema of the same name exists (`body<SettingsPatch>()` →
 * `settingsPatchSchema`), otherwise an `x-ts-type` naming the TypeScript type. SSE and WebSocket endpoints carry
 * `x-sse-data` / `x-websocket` extensions (OpenAPI describes neither well); the prose is docs/api-contract.md.
 *
 * Usage: node scripts/contract-openapi.ts [--check]
 *   --check  fail (exit 1) when docs/openapi.json is not what this script would write (part of check:static)
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import ts from 'typescript';
import * as z from 'zod';
import { API_BASE_URL } from '../config/app.config.ts';
import { formatForRepo } from './lib/format.ts';
import { readPackageInfo, REPO_ROOT } from './lib/paths.ts';

export const OUTPUT = 'docs/openapi.json';
const CONTRACT_DIR = 'src/api/contract';
/**
 * The contract slice the UI kit reads at runtime moved into the kit (src/api/contract re-exports it), so its
 * interfaces and aliases (`ApprovalRisk = string`, …) are read from there too. Read first: a name declared in
 * src/api/contract wins.
 */
const KIT_CONTRACT_DIR = 'packages/ui/src/contract';
const HTTP_DIR = 'src/api/worker/http';
const SCHEMA_FILES = ['src/api/worker/schemas.ts'];

// ── The contract files, read as syntax ─────────────────────────────────────────────────────────────

/** What one `endpoint.<method>(path)…` chain in a contract file says. */
export interface DeclaredEndpoint {
  readonly id: string;
  /** The contract file's basename: the operation's tag. */
  readonly feature: string;
  readonly query?: string;
  readonly body?: string;
  readonly result?: string;
}

export interface QueryField {
  readonly name: string;
  readonly optional: boolean;
  readonly type: string;
}

export interface ContractSyntax {
  readonly endpoints: ReadonlyMap<string, DeclaredEndpoint>;
  /** Interfaces and type literals by name: their fields (used for query parameters). */
  readonly interfaces: ReadonlyMap<string, readonly QueryField[]>;
  /** `type X = string` style aliases: name → the aliased text. */
  readonly aliases: ReadonlyMap<string, string>;
}

const CHAIN_TYPES: Readonly<Record<string, keyof Omit<DeclaredEndpoint, 'id' | 'feature'>>> = {
  query: 'query',
  body: 'body',
  returns: 'result',
  internal: 'result',
};

function fieldsOf(members: ts.NodeArray<ts.TypeElement>, source: ts.SourceFile): QueryField[] {
  return members.flatMap((member) =>
    ts.isPropertySignature(member) && member.type !== undefined
      ? [
          {
            name: member.name.getText(source),
            optional: member.questionToken !== undefined,
            type: member.type.getText(source),
          },
        ]
      : [],
  );
}

/** Reads one contract file's endpoint chains, interfaces and simple aliases. */
export function readContractSource(
  feature: string,
  text: string,
  into: {
    endpoints: Map<string, DeclaredEndpoint>;
    interfaces: Map<string, readonly QueryField[]>;
    aliases: Map<string, string>;
  },
): void {
  const source = ts.createSourceFile(`${feature}.ts`, text, ts.ScriptTarget.Latest, true);
  const visit = (node: ts.Node): void => {
    if (ts.isInterfaceDeclaration(node)) into.interfaces.set(node.name.text, fieldsOf(node.members, source));
    if (ts.isTypeAliasDeclaration(node)) into.aliases.set(node.name.text, node.type.getText(source));
    if (ts.isPropertyAssignment(node) && ts.isCallExpression(node.initializer)) {
      const parts: Record<string, string> = {};
      let call: ts.Expression = node.initializer;
      let rooted = false;
      while (ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression)) {
        const method = call.expression.name.text;
        const key = CHAIN_TYPES[method];
        const typeArg = call.typeArguments?.[0];
        if (key !== undefined && typeArg !== undefined) parts[key] = typeArg.getText(source);
        const target = call.expression.expression;
        if (ts.isIdentifier(target) && target.text === 'endpoint') rooted = true;
        call = target;
      }
      if (rooted) {
        const id = node.name.getText(source);
        into.endpoints.set(id, { id, feature, ...parts });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

export function readContracts(root: string = REPO_ROOT): ContractSyntax {
  const into = {
    endpoints: new Map<string, DeclaredEndpoint>(),
    interfaces: new Map<string, readonly QueryField[]>(),
    aliases: new Map<string, string>(),
  };
  for (const relative of [KIT_CONTRACT_DIR, CONTRACT_DIR]) {
    const dir = path.join(root, relative);
    for (const file of readdirSync(dir)
      .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
      .sort()) {
      readContractSource(file.replace(/\.ts$/, ''), readFileSync(path.join(dir, file), 'utf8'), into);
    }
  }
  return into;
}

// ── The zod schemas ──────────────────────────────────────────────────────────────────────────────

/** `settingsPatchSchema` → `SettingsPatch`. Null for exports that are not named `<name>Schema`. */
export function componentName(exportName: string): string | null {
  const match = /^([a-z][A-Za-z0-9]*)Schema$/.exec(exportName);
  const base = match?.[1];
  return base === undefined ? null : base.charAt(0).toUpperCase() + base.slice(1);
}

const isZod = (value: unknown): value is z.ZodType => value instanceof z.ZodType;

async function importRepo(root: string, rel: string): Promise<Record<string, unknown>> {
  return (await import(pathToFileURL(path.join(root, rel)).href)) as Record<string, unknown>;
}

/** Every exported `<name>Schema` of the HTTP fragments, by component name. */
async function loadSchemas(root: string): Promise<Map<string, z.ZodType>> {
  const files = [
    ...SCHEMA_FILES,
    ...readdirSync(path.join(root, HTTP_DIR))
      .filter((name) => name.endsWith('.ts') && name !== 'types.ts' && !name.endsWith('.test.ts'))
      .sort()
      .map((name) => `${HTTP_DIR}/${name}`),
  ];
  const byName = new Map<string, z.ZodType>();
  for (const file of files) {
    for (const [exportName, value] of Object.entries(await importRepo(root, file))) {
      const name = componentName(exportName);
      // `nullSchema` ("any 2xx, body ignored") is a response without content, not a component.
      if (name === null || !isZod(value) || value instanceof z.ZodNull) continue;
      const existing = byName.get(name);
      if (existing !== undefined && existing !== value)
        throw new Error(`contract-openapi: two schemas are named ${exportName}`);
      byName.set(name, value);
    }
  }
  return byName;
}

// ── Assembly ──────────────────────────────────────────────────────────────────────────────────────

interface EndpointRow {
  readonly method: string;
  readonly path: string;
  readonly kind: 'request' | 'stream' | 'internal';
  readonly anonymous: boolean;
}

/**
 * The wire answers HttpBackend reads inside a route FUNCTION (src/api/worker/http/auth.ts, media.ts), which the
 * contract's `returns<>` (what the client gets) does not name. A new function route that answers JSON adds its
 * schema's component name here; one missing falls back to `x-ts-type`.
 */
const WIRE_RESULTS: Readonly<Record<string, string>> = {
  getSession: 'Session',
  signIn: 'SignInGrant',
  signUp: 'SignUpGrant',
  verifyEmail: 'SignInGrant',
  resetPassword: 'SignInGrant',
  verifySecondFactor: 'SessionGrant',
  signInWithPasskey: 'SessionGrant',
  pollDeviceSignIn: 'DeviceSignInGrant',
};

/** Raster types the media proxy may answer (HttpBackend refuses anything else, SVG included). */
const IMAGE_TYPES = ['image/avif', 'image/webp', 'image/png', 'image/jpeg', 'image/gif'];
/** glTF types the model proxy may answer (MODEL_PROXY_TYPES; HttpBackend refuses anything else). */
const MODEL_TYPES = ['model/gltf-binary', 'model/gltf+json'];

type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };
type JsonObject = Record<string, Json>;

const ref = (name: string): JsonObject => ({ $ref: `#/components/schemas/${name}` });
const NO_CONTENT = 'Any 2xx; the body is ignored.';

function primitive(type: string, aliases: ReadonlyMap<string, string>): JsonObject {
  const resolved = aliases.get(type) ?? type;
  if (resolved === 'string' || resolved === 'number' || resolved === 'boolean') return { type: resolved };
  return { 'x-ts-type': type };
}

function queryParameters(type: string, syntax: ContractSyntax): JsonObject[] {
  const literal = /^\{([\s\S]*)\}$/.exec(type.trim());
  let fields: readonly QueryField[] | undefined = syntax.interfaces.get(type);
  if (fields === undefined && literal !== null) {
    const source = ts.createSourceFile('q.ts', `type Q = ${type};`, ts.ScriptTarget.Latest, true);
    const alias = source.statements[0];
    if (alias !== undefined && ts.isTypeAliasDeclaration(alias) && ts.isTypeLiteralNode(alias.type))
      fields = fieldsOf(alias.type.members, source);
  }
  return (fields ?? []).map((field) => ({
    name: field.name,
    in: 'query',
    required: !field.optional,
    schema: primitive(field.type, syntax.aliases),
  }));
}

/** A request body or JSON result: a component when one has the type's name, else the TypeScript name. */
function typed(type: string, components: ReadonlySet<string>): JsonObject {
  return components.has(type) ? ref(type) : { 'x-ts-type': type };
}

function jsonResponse(schema: JsonObject, description: string): JsonObject {
  return { description, content: { 'application/json': { schema } } };
}

function successResponse(
  id: string,
  row: EndpointRow,
  declared: DeclaredEndpoint | undefined,
  route: unknown,
  names: ReadonlyMap<z.ZodType, string>,
  components: ReadonlySet<string>,
): JsonObject {
  if (id === 'proxyMedia')
    return {
      description: 'The image bytes (raster only).',
      content: Object.fromEntries(
        IMAGE_TYPES.map((type) => [type, { schema: { type: 'string', contentMediaType: type } }]),
      ),
    };
  if (id === 'proxyModel')
    return {
      description: 'The model bytes (glTF 2.0, binary or self-contained JSON).',
      content: Object.fromEntries(
        MODEL_TYPES.map((type) => [type, { schema: { type: 'string', contentMediaType: type } }]),
      ),
    };
  if (row.kind === 'stream')
    return {
      description: 'An SSE stream: each event data field is one JSON StreamEvent (docs/api-contract.md, Streaming).',
      content: { 'text/event-stream': { schema: { type: 'string' }, 'x-sse-data': ref('StreamEvent') } },
    };
  const wire = WIRE_RESULTS[id];
  if (wire !== undefined) return jsonResponse(typed(wire, components), 'OK');
  if (route instanceof z.ZodNull) return { description: NO_CONTENT };
  if (isZod(route)) {
    const name = names.get(route);
    if (name !== undefined) return jsonResponse(ref(name), 'OK');
  }
  const result = declared?.result;
  if (result === undefined || result === 'null') return { description: NO_CONTENT };
  return jsonResponse(typed(result, components), 'OK');
}

function websocketExtension(): JsonObject {
  return {
    url: 'The http(s) → ws(s) form of the base URL, plus this path.',
    frames: 'JSON text frames (docs/api-contract.md, Realtime).',
    clientFrames: { 'x-ts-type': 'RealtimeClientFrame' },
    serverFrames: ref('RealtimeServerFrame'),
    heartbeat: 'The client pings every 25 s; no answer within 10 s replaces the connection.',
    closeCodes: { '4401': 'The token was refused: the client refreshes the session once and reconnects.' },
  };
}

/** `/v1/a/:aId` → `/v1/a/{aId}`. */
const openApiPath = (route: string): string => route.replace(/:([A-Za-z]\w*)/g, '{$1}');
const pathParams = (route: string): string[] => [...route.matchAll(/:([A-Za-z]\w*)/g)].map((match) => match[1] ?? '');

/** The whole document, from a repository root. */
export async function buildOpenApi(root: string = REPO_ROOT): Promise<JsonObject> {
  const { ENDPOINTS } = (await importRepo(root, `${CONTRACT_DIR}/endpoints.ts`)) as {
    ENDPOINTS: Readonly<Record<string, EndpointRow>>;
  };
  const { loadHttpRoutes } = (await importRepo(root, 'src/api/worker/http/routes.ts')) as {
    loadHttpRoutes: () => Promise<Readonly<Record<string, unknown>>>;
  };
  const HTTP_ROUTES = await loadHttpRoutes();
  const syntax = readContracts(root);
  const schemas = await loadSchemas(root);

  // Route schemas nobody exported by name become `<EndpointId>Result`.
  const names = new Map<z.ZodType, string>([...schemas].map(([name, schema]) => [schema, name]));
  for (const [id, route] of Object.entries(HTTP_ROUTES).sort(([a], [b]) => a.localeCompare(b))) {
    if (!isZod(route) || route instanceof z.ZodNull || names.has(route)) continue;
    const name = `${id.charAt(0).toUpperCase()}${id.slice(1)}Result`;
    names.set(route, name);
    schemas.set(name, route);
  }
  const registry = z.registry<{ id: string }>();
  for (const [name, schema] of [...schemas].sort(([a], [b]) => a.localeCompare(b))) registry.add(schema, { id: name });
  const converted = z.toJSONSchema(registry, {
    target: 'draft-2020-12',
    io: 'input',
    unrepresentable: 'any',
    uri: (id) => `#/components/schemas/${id}`,
  }) as { schemas: Record<string, JsonObject> };
  const components = new Set(Object.keys(converted.schemas));

  const paths: Record<string, Record<string, JsonObject>> = {};
  for (const [id, row] of Object.entries(ENDPOINTS)) {
    const declared = syntax.endpoints.get(id);
    const parameters: JsonObject[] = [
      ...pathParams(row.path).map((name) => ({
        name,
        in: 'path',
        required: true,
        schema: { type: 'string', minLength: 1 },
      })),
      ...(declared?.query === undefined ? [] : queryParameters(declared.query, syntax)),
    ];
    const operation: JsonObject = {
      operationId: id,
      tags: [declared?.feature ?? 'other'],
      'x-endpoint-kind': row.kind,
      ...(row.anonymous ? { security: [] } : {}),
      ...(parameters.length > 0 ? { parameters } : {}),
    };
    if (id === 'uploadChunk') {
      operation['requestBody'] = {
        required: true,
        content: {
          'application/octet-stream': { schema: { type: 'string', contentMediaType: 'application/octet-stream' } },
        },
      };
    } else if (declared?.body !== undefined) {
      operation['requestBody'] = {
        required: true,
        content: { 'application/json': { schema: typed(declared.body, components) } },
      };
    }
    if (id === 'realtime') {
      operation['x-websocket'] = websocketExtension();
      operation['responses'] = { '101': { description: 'Switching Protocols: the realtime WebSocket.' } };
    } else {
      operation['responses'] = {
        '200': successResponse(id, row, declared, HTTP_ROUTES[id], names, components),
        default: jsonResponse(ref('ApiError'), 'The error envelope (docs/api-contract.md, Errors).'),
      };
    }
    const key = openApiPath(row.path);
    paths[key] = { ...paths[key], [row.method.toLowerCase()]: operation };
  }

  const { name, version } = readPackageInfo(root);
  return {
    openapi: '3.1.1',
    info: {
      title: `${name} API (draft contract)`,
      version,
      description:
        'Generated by `pnpm contract:openapi` from src/api/contract and the zod schemas in src/api/worker/http. ' +
        'Do not edit by hand. Prose, pagination, streaming, realtime and error rules: docs/api-contract.md.',
    },
    servers: [{ url: API_BASE_URL }],
    security: [{ bearer: [] }],
    paths: Object.fromEntries(Object.entries(paths).sort(([a], [b]) => a.localeCompare(b))),
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
      schemas: Object.fromEntries(
        Object.entries(converted.schemas)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, schema]) => [key, clean(schema) as Json]),
      ),
    },
  };
}

/**
 * Drops what does not belong in an OpenAPI component: `$schema`/`$id` (the components share one document),
 * `readOnly` (zod's `.readonly()` is about TypeScript, not response-only fields) and the long `pattern` zod adds
 * next to `format: date-time`.
 */
export function clean(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(clean);
  if (typeof value !== 'object' || value === null) return value;
  const record = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(record)) {
    if (key === '$schema' || key === '$id' || key === 'readOnly') continue;
    if (key === 'pattern' && record['format'] === 'date-time') continue;
    out[key] = clean(child);
  }
  return out;
}

export async function renderOpenApi(root: string = REPO_ROOT): Promise<string> {
  return formatForRepo(OUTPUT, `${JSON.stringify(await buildOpenApi(root), null, 2)}\n`);
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { check: { type: 'boolean', default: false } }, strict: true });
  const next = await renderOpenApi();
  const file = path.join(REPO_ROOT, OUTPUT);
  let current = '';
  try {
    current = readFileSync(file, 'utf8');
  } catch {
    // Missing: written below, or reported as stale.
  }
  if (values.check) {
    if (current !== next) {
      console.error(`contract-openapi: ${OUTPUT} is stale. Run \`pnpm contract:openapi\` and commit the result.`);
      process.exit(1);
    }
    console.log(`contract-openapi: ${OUTPUT} is up to date`);
    return;
  }
  if (current === next) console.log(`contract-openapi: ${OUTPUT} unchanged`);
  else {
    writeFileSync(file, next);
    console.log(`contract-openapi: wrote ${OUTPUT}`);
  }
}

if (import.meta.main) await main();
