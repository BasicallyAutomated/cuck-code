/**
 * The API reference's model, read from the generated OpenAPI document (docs/openapi.json, `pnpm contract:openapi`):
 * operations grouped by tag, each with its parameters and the top-level properties of its request and response
 * bodies. Only what a reader scans for; the full contract is the JSON file itself.
 */

type Json = Readonly<Record<string, unknown>>;

export interface ApiProperty {
  readonly name: string;
  readonly type: string;
  readonly required: boolean;
}

export interface ApiBody {
  /** The schema's name (`$ref`), when it has one. */
  readonly name: string | null;
  readonly type: string;
  readonly properties: readonly ApiProperty[];
}

export interface ApiOperation {
  readonly id: string;
  readonly method: string;
  readonly path: string;
  readonly kind: 'request' | 'stream' | 'internal';
  readonly description: string | null;
  readonly parameters: readonly (ApiProperty & { readonly location: string })[];
  readonly request: ApiBody | null;
  readonly response: ApiBody | null;
}

export interface ApiTag {
  readonly tag: string;
  readonly slug: string;
  readonly operations: readonly ApiOperation[];
}

export interface ApiReference {
  readonly title: string;
  readonly version: string;
  readonly tags: readonly ApiTag[];
}

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

const record = (value: unknown): Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {};

const text = (value: unknown, fallback: string): string =>
  typeof value === 'string' ? value : typeof value === 'number' ? String(value) : fallback;

const refName = (ref: unknown): string | null =>
  typeof ref === 'string' && ref.startsWith('#/components/schemas/') ? ref.slice('#/components/schemas/'.length) : null;

/** A short type label: `string`, `Message[]`, `"up" | "down"`, `Conversation | null`, `object`. */
export function typeLabel(schema: unknown, depth = 0): string {
  const node = record(schema);
  const name = refName(node['$ref']);
  if (name !== null) return name;
  if (depth > 3) return 'object';
  if (Array.isArray(node['enum'])) return node['enum'].map((value) => JSON.stringify(value)).join(' | ');
  if ('const' in node) return JSON.stringify(node['const']);
  for (const key of ['anyOf', 'oneOf', 'allOf'] as const) {
    const options = node[key];
    if (Array.isArray(options)) {
      const labels = [...new Set(options.map((option) => typeLabel(option, depth + 1)))];
      return labels.join(key === 'allOf' ? ' & ' : ' | ');
    }
  }
  const type = node['type'];
  if (Array.isArray(type)) return type.map(String).join(' | ');
  if (type === 'array') return `${typeLabel(node['items'], depth + 1)}[]`;
  if (typeof type === 'string') return type;
  return 'unknown';
}

function body(content: unknown, schemas: Json): ApiBody | null {
  const media = record(content);
  const entry = record(media['application/json'] ?? media['text/event-stream'] ?? Object.values(media)[0]);
  const schema = entry['schema'];
  if (schema === undefined) return null;
  const name = refName(record(schema)['$ref']);
  const resolved = name === null ? record(schema) : record(schemas[name]);
  const required = new Set(Array.isArray(resolved['required']) ? resolved['required'].map(String) : []);
  const properties = Object.entries(record(resolved['properties'])).map(([property, value]) => ({
    name: property,
    type: typeLabel(value),
    required: required.has(property),
  }));
  return { name, type: typeLabel(schema), properties };
}

export function slugOfTag(tag: string): string {
  return tag
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Reads an OpenAPI 3.1 document (as parsed JSON). `hiddenTags` are left out. */
export function readApiReference(document: unknown, hiddenTags: readonly string[] = []): ApiReference {
  const root = record(document);
  const info = record(root['info']);
  const schemas = record(record(root['components'])['schemas']);
  const byTag = new Map<string, ApiOperation[]>();
  for (const [path, item] of Object.entries(record(root['paths']))) {
    for (const method of METHODS) {
      const op = record(record(item)[method]);
      if (Object.keys(op).length === 0) continue;
      const tags = Array.isArray(op['tags']) ? op['tags'].map(String) : ['other'];
      const kind = op['x-endpoint-kind'];
      const responses = record(op['responses']);
      const success = Object.entries(responses).find(([status]) => status.startsWith('2'))?.[1];
      const requestBody = record(op['requestBody']);
      const operation: ApiOperation = {
        id: text(op['operationId'], `${method}-${path}`),
        method: method.toUpperCase(),
        path,
        kind: kind === 'stream' || kind === 'internal' ? kind : 'request',
        description: typeof op['description'] === 'string' ? op['description'] : null,
        parameters: (Array.isArray(op['parameters']) ? op['parameters'] : []).map((parameter) => {
          const p = record(parameter);
          return {
            name: text(p['name'], ''),
            location: text(p['in'], ''),
            type: typeLabel(p['schema']),
            required: p['required'] === true,
          };
        }),
        request: requestBody['content'] === undefined ? null : body(requestBody['content'], schemas),
        response: success === undefined ? null : body(record(success)['content'], schemas),
      };
      for (const tag of tags) {
        if (hiddenTags.includes(tag)) continue;
        const list = byTag.get(tag) ?? [];
        list.push(operation);
        byTag.set(tag, list);
      }
    }
  }
  const tags = [...byTag.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([tag, operations]) => ({
      tag,
      slug: slugOfTag(tag),
      operations: operations.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method)),
    }));
  return { title: text(info['title'], 'API'), version: text(info['version'], ''), tags };
}
