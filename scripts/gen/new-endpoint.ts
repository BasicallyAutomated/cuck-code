/**
 * new:endpoint — adds one endpoint to a feature's API, in all four fragments, with placeholder types that compile:
 *  - src/api/contract/<feature>.ts: `<Name>Result` (and `<Name>Request` for POST/PATCH) TODO interfaces, the
 *    endpoint row and the ApiClient method;
 *  - src/api/worker/http/<feature>.ts: the zod schemas and the route; tests/unit/features/<feature>/schemas.test.ts:
 *    their type-equality lines;
 *  - src/api/worker/mock/<feature>.ts: the handler (`mock.query` for GET, `mock.mutation` otherwise);
 *  - src/mocks/<feature>.mock.ts: the variants (`MockVariants` for GET, `MockMutationVariants` otherwise);
 *  - docs/api-contract.md: the endpoint row.
 * Each lands at the file's `@gen:<name>` anchor (types, endpoints, client, schemas, http, handlers, mock-variants,
 * schema-types). The feature's files must exist (pnpm new:feature creates them with the anchors).
 *
 * Usage: pnpm new:endpoint <feature> <name> --method GET|POST|PATCH|DELETE --path /v1/...
 */
import { parseArgs } from 'node:util';
import { camelCase, ENDPOINT_NAME, GenError, KEBAB_CASE } from './lib/names.ts';
import { out, runMain } from './lib/io.ts';
import { refreshDocs } from './lib/map.ts';
import { refreshOpenApi } from './lib/openapi.ts';
import { Plan } from './lib/plan.ts';
import { appendTableRow, endpointIdsOf, ensureImport, hasAnchor, insertAtAnchor } from './lib/text.ts';

export const USAGE = 'Usage: pnpm new:endpoint <feature> <name> --method GET|POST|PATCH|DELETE --path /v1/...';

const METHODS = ['GET', 'POST', 'PATCH', 'DELETE'] as const;
type Method = (typeof METHODS)[number];
/** The composition test's rule: /v1 then segments of letters and hyphens, `:name` for parameters. */
const PATH = /^\/v1(?:\/:?[a-zA-Z-]+)+$/;

export interface NewEndpointArgs {
  readonly feature: string;
  readonly name: string;
  readonly method: string;
  readonly path: string;
}

const upperFirst = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export function planEndpoint(plan: Plan, args: NewEndpointArgs): void {
  const { feature, name, path } = args;
  const method = args.method.toUpperCase() as Method;
  if (!KEBAB_CASE.test(feature)) throw new GenError(`feature id must be kebab-case, got '${feature}'`);
  if (!ENDPOINT_NAME.test(name))
    throw new GenError(`endpoint name must be camelCase letters (like createTask), got '${name}'`);
  if (!METHODS.includes(method)) throw new GenError(`--method must be one of ${METHODS.join(', ')}`);
  if (!PATH.test(path))
    throw new GenError(`--path must look like /v1/things/:thingId (letters, hyphens), got '${path}'`);

  const files = {
    contract: `src/api/contract/${feature}.ts`,
    http: `src/api/worker/http/${feature}.ts`,
    mock: `src/api/worker/mock/${feature}.ts`,
    mockData: `src/mocks/${feature}.mock.ts`,
    test: `tests/unit/features/${feature}/schemas.test.ts`,
    doc: 'docs/api-contract.md',
  };
  const anchors: Readonly<Record<string, readonly string[]>> = {
    [files.contract]: ['types', 'endpoints', 'client'],
    [files.http]: ['schemas', 'http'],
    [files.mock]: ['handlers'],
    [files.mockData]: ['mock-variants'],
  };
  for (const [file, required] of Object.entries(anchors)) {
    if (!plan.exists(file)) throw new GenError(`${file} does not exist: is '${feature}' a feature with an API?`);
    const text = plan.read(file);
    const missing = required.filter((anchor) => !hasAnchor(text, anchor));
    if (missing.length > 0) {
      throw new GenError(
        `${file} has no ${missing.map((anchor) => `\`// @gen:${anchor}\``).join(', ')} anchor: add the endpoint by ` +
          'hand (docs/api-contract.md › Composed API), or add the anchors where new entries belong',
      );
    }
  }
  for (const file of plan.files(['src/api/contract'], (rel) => rel.endsWith('.ts'))) {
    const text = plan.read(file);
    if (endpointIdsOf(text).includes(name)) throw new GenError(`endpoint '${name}' already exists (${file})`);
    if (new RegExp(`\\.\\s*${method.toLowerCase()}\\(\\s*'${path}'`).test(text)) {
      throw new GenError(`${method} ${path} already exists (${file})`);
    }
  }

  const Name = upperFirst(name);
  const api = `${camelCase(feature)}Api`;
  const result = `${Name}Result`;
  const request = `${Name}Request`;
  const resultSchema = `${name}ResultSchema`;
  const requestSchema = `${name}RequestSchema`;
  const hasBody = method === 'POST' || method === 'PATCH';
  const params = [...path.matchAll(/:(\w+)/g)].map((match) => match[1] ?? '');
  const isQuery = method === 'GET';

  // Contract: types, endpoint row, client method.
  plan.edit(files.contract, (text) => {
    let out = ensureImport(text, './common.ts', 'Id', true);
    const types = [
      `/** TODO: what ${method} ${path} answers (keep the zod schema in worker/http/${feature}.ts in step). */`,
      `export interface ${result} {`,
      '  readonly id: Id;',
      '}',
      '',
      ...(hasBody
        ? [
            `/** TODO: what ${method} ${path} takes. */`,
            `export interface ${request} {`,
            '  readonly title: string;',
            '}',
            '',
          ]
        : []),
    ].join('\n');
    out = insertAtAnchor(out, 'types', types, files.contract);
    const row = `${name}: endpoint.${method.toLowerCase()}('${path}')${hasBody ? `.body<${request}>()` : ''}.returns<${result}>(),`;
    out = insertAtAnchor(out, 'endpoints', row, files.contract);
    const signature = [
      ...params.map((param) => `${param}: Id`),
      ...(hasBody ? [`body: ${request}`] : []),
      'options?: RequestOptions',
    ].join(', ');
    const parts = [...(params.length > 0 ? [`path: { ${params.join(', ')} }`] : []), ...(hasBody ? ['body'] : [])].join(
      ', ',
    );
    return insertAtAnchor(
      out,
      'client',
      `${name}: (${signature}) => request('${name}', { ${parts} }, options),`,
      files.contract,
    );
  });

  // HTTP: schemas and the route.
  plan.edit(files.http, (text) => {
    let out = ensureImport(text, '../schemas.ts', 'id');
    const schemas = [
      `export const ${resultSchema} = z.object({ id }).readonly();`,
      ...(hasBody ? ['', `export const ${requestSchema} = z.object({ title: z.string() }).readonly();`] : []),
      '',
    ].join('\n');
    out = insertAtAnchor(out, 'schemas', schemas, files.http);
    return insertAtAnchor(out, 'http', `${name}: ${resultSchema},`, files.http);
  });

  // Mock behaviour.
  plan.edit(files.mock, (text) => {
    const handler = isQuery
      ? [
          `${name}: (_params, ctx) => {`,
          `  const variants = mock.data.endpoints.${name};`,
          `  return mock.query('${name}', undefined, null, ctx, variants, (mode) =>`,
          `    mode === 'empty' ? variants.empty : variants.populated,`,
          '  );',
          '},',
        ]
      : [
          `// TODO: apply the change to this fragment's in-memory state, then answer it.`,
          `${name}: (_params, ctx) => {`,
          `  const variants = mock.data.endpoints.${name};`,
          `  return mock.mutation('${name}', null, ctx, variants, () => variants.success);`,
          '},',
        ];
    return insertAtAnchor(text, 'handlers', handler.join('\n'), files.mock);
  });

  // Mock data.
  plan.edit(files.mockData, (text) => {
    let out = ensureImport(text, '../api/contract/index.ts', result, true);
    out = ensureImport(out, './errors.ts', 'apiError');
    out = ensureImport(out, './types.ts', isQuery ? 'MockVariants' : 'MockMutationVariants', true);
    const sample = `{ id: '${feature}-${name.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`)}-1' }`;
    const requestId = `mock-req-${name.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`)}`;
    const variants = isQuery
      ? [
          `${name}: {`,
          `  populated: ${sample},`,
          `  empty: ${sample},`,
          `  error: apiError('unavailable', 'TODO: why ${name} failed.', '${requestId}', true),`,
          '  loading: { delayMs: 1_600 },',
          `} satisfies MockVariants<${result}>,`,
        ]
      : [
          `${name}: {`,
          `  success: ${sample},`,
          `  error: apiError('validation', 'TODO: why ${name} was refused.', '${requestId}', false),`,
          `} satisfies MockMutationVariants<${result}>,`,
        ];
    return insertAtAnchor(out, 'mock-variants', variants.join('\n'), files.mockData);
  });

  // The schemas' type-equality lines.
  const typeLines = [
    `expectTypeOf<z.infer<typeof ${resultSchema}>>().toEqualTypeOf<${result}>();`,
    ...(hasBody ? [`expectTypeOf<z.infer<typeof ${requestSchema}>>().toEqualTypeOf<${request}>();`] : []),
  ].join('\n');
  const contractIndex = '../../../../src/api/contract/index.ts';
  const httpModule = `../../../../src/api/worker/http/${feature}.ts`;
  if (!plan.exists(files.test)) {
    plan.create(
      files.test,
      [
        `/** ${feature}: each HTTP schema infers exactly its contract interface (compile-time equality). */`,
        "import { describe, expectTypeOf, it } from 'vitest';",
        "import type * as z from 'zod';",
        '',
        `describe('${feature} schemas ⇄ contract interfaces', () => {`,
        "  it('each schema infers exactly its interface', () => {",
        '    // @gen:schema-types',
        '  });',
        '});',
        '',
      ].join('\n'),
    );
  }
  plan.edit(files.test, (text) => {
    let out = ensureImport(text, contractIndex, result, true);
    if (hasBody) out = ensureImport(out, contractIndex, request, true);
    out = ensureImport(out, httpModule, resultSchema);
    if (hasBody) out = ensureImport(out, httpModule, requestSchema);
    return insertAtAnchor(out, 'schema-types', typeLines, files.test);
  });

  // The doc row.
  const call = [...params, ...(hasBody ? ['body'] : [])].join(', ');
  plan.edit(files.doc, (text) =>
    appendTableRow(
      text,
      '## Endpoints',
      `| \`${name}\` | \`${method}\` | \`${path}\` | ${hasBody ? `\`${request}\`` : '—'} | \`${result}\` | \`${name}(${call})\` |`,
      files.doc,
    ),
  );
  plan.note(
    [
      `Next: shape ${result}${hasBody ? ` and ${request}` : ''} (contract + zod schema together), make the mock handler`,
      `real, and call it as api.${name}(…) from the feature. ${api} lists it already. Then: pnpm verify.`,
    ].join('\n'),
  );
}

async function main(argv: readonly string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      method: { type: 'string' },
      path: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
  });
  const [feature, name, ...extra] = positionals;
  if (values.help || feature === undefined || name === undefined || extra.length > 0) {
    process.stdout.write(`${USAGE}\n`);
    process.exitCode = values.help ? 0 : 1;
    return;
  }
  if (values.method === undefined || values.path === undefined)
    throw new GenError(`--method and --path are required\n${USAGE}`);
  const plan = new Plan();
  planEndpoint(plan, { feature, name, method: values.method, path: values.path });
  await plan.commit();
  await refreshOpenApi(plan.root, out);
  // The feature's card lists its endpoints.
  refreshDocs(plan.root, out);
}

if (import.meta.main) runMain('new:endpoint', main);
