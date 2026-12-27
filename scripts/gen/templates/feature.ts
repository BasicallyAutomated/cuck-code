/**
 * Source templates for `pnpm new:feature`. Each returns a whole file; Prettier formats it on commit. The generated
 * feature follows the Workspace/Dashboard pattern: a manifest, a lazy route module, a page with an h1 (ShellPage)
 * and one StateView over a useQuery (loading, error with retry, empty, populated), its own copy module, a GET
 * endpoint composed from four API fragments, and tests for every state.
 */
import type { FeatureNames } from '../lib/names.ts';

export interface FeatureOptions {
  readonly names: FeatureNames;
  readonly icon: string;
  readonly nav: boolean;
  readonly api: boolean;
  readonly navPriority: number;
}

/** Ids derived from the feature id for its GET endpoint and types. */
export function apiNames({ pascal, camel, id }: FeatureNames) {
  return {
    endpoint: `get${pascal}`,
    path: `/v1/${id}`,
    data: `${pascal}Data`,
    item: `${pascal}Item`,
    dataSchema: `${camel}DataSchema`,
    itemSchema: `${camel}ItemSchema`,
    api: `${camel}Api`,
    http: `${camel}Http`,
    mock: `create${pascal}Mock`,
    mockFragment: `${camel}MockFragment`,
    mocks: `create${pascal}Mocks`,
  };
}

/** The page's primary query (./queries.ts): its options builder. */
const queryName = ({ camel }: FeatureNames): string => `${camel}Query`;

export function manifest({ names, icon, nav, navPriority, api }: FeatureOptions): string {
  const route = `{ id: '${names.id}', titleKey: 'shell.routes.${names.id}', load: () => import('./route.tsx') }`;
  const navLine = nav
    ? `  nav: { icon: '${icon}', titleKey: 'shell.routes.${names.id}', navPriority: ${String(navPriority)} },\n`
    : '';
  // With server data: hovering, focusing or touching a link to the tab warms its query (src/app/prefetch).
  const prefetchLine = api
    ? `  prefetch: ({ queryClient, api }) => queryClient.query(${queryName(names)}(api)),\n`
    : '';
  const queriesImport = api ? `import { ${queryName(names)} } from './queries.ts';\n` : '';
  return `/** The ${names.id} feature's manifest: its route${nav ? ' and tab' : ''}. Enable, disable or reorder it in config/features.ts. */
import { defineFeature } from '../../app/features/manifest.ts';
${queriesImport}
export const feature = defineFeature({
  id: '${names.id}',
  // Its catalog (src/copy/en/${names.id}.ts) loads with its code, not at start-up.
  copy: () => import('../../copy/en/${names.id}.ts'),
  routes: [${route}],
${navLine}${prefetchLine}});
`;
}

/** The page's server state as query options, shared by its hook and the manifest's `prefetch`. */
export function queries(options: FeatureOptions): string {
  const { names } = options;
  const a = apiNames(names);
  return `/**
 * The ${names.id} page's server state, shared by its hook (use-${names.id}.ts) and its manifest's \`prefetch\`
 * (feature.ts), so the key and the request cannot drift apart. Light on purpose (no React, no copy): the manifest
 * is part of the entry chunk.
 */
import { queryOptions } from '@tanstack/react-query';
import type { ApiClient } from '../../api/index.ts';

/** TanStack Query key owned by the ${names.id} page. */
export const ${names.constant}_QUERY_KEY = ['${names.id}'] as const;

/** ${a.path}: the page's primary query. */
export function ${queryName(names)}(api: ApiClient) {
  return queryOptions({ queryKey: ${names.constant}_QUERY_KEY, queryFn: ({ signal }) => api.${a.endpoint}({ signal }) });
}
`;
}

export function routeModule({ names }: FeatureOptions): string {
  return `/** /${names.id} route module (react-router object-form lazy: the router loads \`Component\`). */
import { ${names.pascal}Page } from './${names.pascal}Page.tsx';

export function Component() {
  return <${names.pascal}Page />;
}
`;
}

export function moduleCss({ names }: FeatureOptions): string {
  return `/* The ${names.id} page's content column, aligned with the page header (tokens only; layer features). */
@layer features {
  .content {
    padding: var(--space-2) var(--space-4);
    padding-block-end: calc(var(--space-8) + env(safe-area-inset-bottom, 0));

    :global([data-layout='medium']) &,
    :global([data-layout='expanded']) & {
      padding-inline: var(--space-6);
    }
  }
}
`;
}

export function queryHook(options: FeatureOptions): string {
  const { names } = options;
  const a = apiNames(names);
  return `/** The ${names.id} page's server state: one TanStack query over ${a.path} (\`api.${a.endpoint}\`, ./queries.ts). */
import { useQuery } from '@tanstack/react-query';
import { useServices } from '../../app/services.ts';
import { ${queryName(names)} } from './queries.ts';

export { ${names.constant}_QUERY_KEY } from './queries.ts';

export function use${names.pascal}() {
  const { api } = useServices();
  return useQuery(${queryName(names)}(api));
}
`;
}

export function page(options: FeatureOptions): string {
  const { names, icon, api } = options;
  if (!api) return staticPage(options);
  const a = apiNames(names);
  return `import { useCallback } from 'react';
import type { ${a.data} } from '../../api/contract/index.ts';
import { formatDate, ShellPage, toAsyncState } from '../../app/shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import { Card, Grid, Heading, Stack, StateView, Text } from '@cuckcode/ui';
import styles from './${names.id}.module.css';
import { use${names.pascal} } from './use-${names.id}.ts';

const isEmpty = (data: ${a.data}): boolean => data.items.length === 0;

/**
 * /${names.id}: TODO say what this page is for. The h1 stays outside StateView, which renders the four states of
 * ${a.path}: loading, error (with Retry), empty and populated.
 */
export function ${names.pascal}Page() {
  const t = useCopy();
  const query = use${names.pascal}();
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, retry);

  return (
    <ShellPage title={t('shell.routes.${names.id}')}>
      <div className={styles['content']}>
        <StateView
          state={state}
          label={t('${names.camel}.regionLabel')}
          isEmpty={isEmpty}
          empty={{
            icon: '${icon}',
            title: t('${names.camel}.empty.title'),
            description: t('${names.camel}.empty.description'),
          }}
          errorTitle={t('${names.camel}.errorTitle')}
        >
          {(data) => (
            <Grid as="ul" minColumn="md" gap="4">
              {data.items.map((item) => (
                <Card key={item.id} as="li">
                  <Stack gap="1">
                    <Heading level={2} size="md">
                      {item.title}
                    </Heading>
                    <Text as="time" size="xs" tone="subtle" dateTime={item.updatedAt}>
                      {t('${names.camel}.updated', { date: formatDate(item.updatedAt) })}
                    </Text>
                  </Stack>
                </Card>
              ))}
            </Grid>
          )}
        </StateView>
      </div>
    </ShellPage>
  );
}
`;
}

function staticPage({ names, icon }: FeatureOptions): string {
  return `import { ShellPage } from '../../app/shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import { EmptyState } from '@cuckcode/ui';
import styles from './${names.id}.module.css';

/** /${names.id}: TODO say what this page is for. No server data yet (generated with --no-api). */
export function ${names.pascal}Page() {
  const t = useCopy();
  return (
    <ShellPage title={t('shell.routes.${names.id}')}>
      <div className={styles['content']}>
        <EmptyState
          icon="${icon}"
          title={t('${names.camel}.empty.title')}
          description={t('${names.camel}.empty.description')}
        />
      </div>
    </ShellPage>
  );
}
`;
}

export function copyModule({ names, api }: FeatureOptions): string {
  const lower = names.title.toLowerCase();
  const data = api
    ? `  /** Accessible name of the page's StateView region: never the page title (the page itself is a region by that name). */
  regionLabel: '${names.title} list',
  errorTitle: 'Couldn’t load ${lower}',
`
    : '';
  const updated = api ? `  updated: 'Updated {date}',\n` : '';
  return `/** Copy owned by the ${names.id} feature. Every user-visible string comes from the catalog. */
export const ${names.camel} = {
${data}  empty: {
    title: 'Nothing here yet',
    description: '${names.title} will show up here.',
  },
${updated}} as const;
`;
}

/**
 * The copy module of a complete language (config/locales.ts: `status: 'complete'`), src/copy/<locale>/<id>.ts: the
 * same keys as the English module, so check:locales passes as generated. The texts are English's until a person
 * translates them, and each file says so with a `TODO: translate` (the generator's TODO convention, like the
 * contract's fields); the route title in that language's shell.ts carries the same marker.
 */
export function translationModule(options: FeatureOptions, language: string): string {
  const { names } = options;
  const body = copyModule(options)
    .split('\n')
    .slice(1) // the English header comment
    .join('\n')
    .replace(/\} as const;\n$/, `} as const satisfies Translation<Catalog['${names.camel}']>;\n`);
  return `/** ${language}: the \`${names.camel}\` module of the English catalog. TODO: translate (the texts are English's). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

${body}`;
}

/** The tab's title in a complete language's shell.ts (\`routes\`): English's until translated, and marked so. */
export const translatedRouteTitle = ({ names }: FeatureOptions): string =>
  `${names.key}: '${names.title.replaceAll("'", '’')}', // TODO: translate`;

export function contract(options: FeatureOptions): string {
  const { names } = options;
  const a = apiNames(names);
  return `/** The ${names.id} feature's API. Placeholder shapes: replace the TODO fields with the real ones. */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/** One item on the ${names.id} page. TODO: the real fields (update the zod schema in worker/http/${names.id}.ts too). */
export interface ${a.item} {
  readonly id: Id;
  readonly title: string;
  readonly updatedAt: IsoTimestamp;
}

/** What GET ${a.path} answers. */
export interface ${a.data} {
  readonly items: readonly ${a.item}[];
}

// @gen:types

export const ${a.api} = defineApi({
  endpoints: {
    ${a.endpoint}: endpoint.get('${a.path}').returns<${a.data}>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    ${a.endpoint}: (options?: RequestOptions) => request('${a.endpoint}', {}, options),
    // @gen:client
  }),
});
`;
}

export function httpFragment(options: FeatureOptions): string {
  const { names } = options;
  const a = apiNames(names);
  return `/** ${names.title} over HTTP: the zod schemas HttpBackend validates the answers with (each infers its contract type). */
import * as z from 'zod';
import type { ${a.api} } from '../../contract/index.ts';
import { id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';

export const ${a.itemSchema} = z.object({ id, title: z.string(), updatedAt: timestamp }).readonly();

export const ${a.dataSchema} = z.object({ items: z.array(${a.itemSchema}).readonly() }).readonly();

// @gen:schemas

export const ${a.http} = {
  ${a.endpoint}: ${a.dataSchema},
  // @gen:http
} satisfies HttpRoutesFor<typeof ${a.api}>;
`;
}

export function mockFragment(options: FeatureOptions): string {
  const { names } = options;
  const a = apiNames(names);
  return `/** ${names.title}'s mock fragment: serves the variants in src/mocks/${names.id}.mock.ts (it holds no data itself). */
import type { ${a.api} } from '../../contract/index.ts';
import { ${a.mocks} } from '../../../mocks/${names.id}.mock.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const ${a.mock}: MockFeature<typeof ${a.api}> = (mock) => ({
  ${a.endpoint}: (_params, ctx) => {
    const variants = mock.data.endpoints.${a.endpoint};
    return mock.query('${a.endpoint}', undefined, null, ctx, variants, (mode) =>
      mode === 'empty' ? variants.empty : variants.populated,
    );
  },
  // @gen:handlers
});

/** ${names.title}'s fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const ${a.mockFragment}: MockFragment<typeof ${a.api}> = {
  data: ${a.mocks},
  handlers: ${a.mock},
};
`;
}

export function mockData(options: FeatureOptions): string {
  const { names } = options;
  const a = apiNames(names);
  return `/**
 * Stub data for the ${names.id} feature: ALL of its mock data lives here, keyed by endpoint id (the \`?mock=\`
 * grammar picks a variant). Timestamps are fixed relative to MOCK_EPOCH_MS, so every run is reproducible.
 */
import type { ${a.data} } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockVariants } from './types.ts';

export const ${names.constant}_ITEM_COUNT = 6;

const HOUR_MS = 60 * 60_000;

export function generate${names.pascal}(): ${a.data} {
  return {
    items: Array.from({ length: ${names.constant}_ITEM_COUNT }, (_, index) => ({
      id: \`${names.id}-\${String(index + 1)}\`,
      title: \`Sample item \${String(index + 1)}\`,
      updatedAt: new Date(MOCK_EPOCH_MS - (index + 1) * 5 * HOUR_MS).toISOString(),
    })),
  };
}

export function ${a.mocks}() {
  return {
    ${a.endpoint}: {
      populated: generate${names.pascal}(),
      empty: { items: [] },
      error: apiError('unavailable', '${names.title} is temporarily unavailable.', 'mock-req-${a.endpoint.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<${a.data}>,
    // @gen:mock-variants
  };
}
`;
}

export function schemasTest(options: FeatureOptions): string {
  const { names } = options;
  const a = apiNames(names);
  return `/** ${names.title}: each HTTP schema infers exactly its contract interface (compile-time equality). */
import { describe, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type { ${a.data}, ${a.item} } from '../../../../src/api/contract/index.ts';
import { ${a.dataSchema}, ${a.itemSchema} } from '../../../../src/api/worker/http/${names.id}.ts';

describe('${names.id} schemas ⇄ contract interfaces', () => {
  it('each schema infers exactly its interface', () => {
    expectTypeOf<z.infer<typeof ${a.itemSchema}>>().toEqualTypeOf<${a.item}>();
    expectTypeOf<z.infer<typeof ${a.dataSchema}>>().toEqualTypeOf<${a.data}>();
    // @gen:schema-types
  });
});
`;
}

export function pageTest({ names, api }: FeatureOptions): string {
  if (!api) {
    return `/** The ${names.id} page (no server data): its h1 and its empty state. */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { ${names.pascal}Page } from '../../../../src/features/${names.id}/${names.pascal}Page.tsx';
import { createTestServices, TestProviders } from '../../shell/harness.tsx';
import { pageTitle } from '../../pages/page-states.tsx';

afterEach(cleanup);

describe('${names.id} page', () => {
  it('renders its h1 and the empty state', () => {
    render(
      <TestProviders services={createTestServices()}>
        <${names.pascal}Page />
      </TestProviders>,
    );
    expect(screen.getByRole('heading', { level: 1, name: pageTitle('${names.id}') })).toBeInTheDocument();
    expect(screen.getByText(t('${names.camel}.empty.title'))).toBeInTheDocument();
  });
});
`;
  }
  return `/** The ${names.id} page in its four states (loading, error, empty, populated) against the in-process MockBackend. */
import { t } from '../../../../src/copy/index.ts';
import { ${names.pascal}Page } from '../../../../src/features/${names.id}/${names.pascal}Page.tsx';
import { describePageStates, pageTitle } from '../../pages/page-states.tsx';

describePageStates({
  name: '${names.id}',
  Page: ${names.pascal}Page,
  title: pageTitle('${names.id}'),
  region: t('${names.camel}.regionLabel'),
  emptyTitle: t('${names.camel}.empty.title'),
  errorTitle: t('${names.camel}.errorTitle'),
  content: 'listitem',
});
`;
}

export function e2eSpec({ names, api }: FeatureOptions): string {
  const title = names.key === names.id ? `en.shell.routes.${names.id}` : `en.shell.routes['${names.id}']`;
  if (!api) {
    return `/** The ${names.id} page (no server data): its h1, axe and the data-ui check in light and dark. */
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, reapplyScheme, SCHEMES } from './support.ts';

test.skip(!featureEnabled('${names.id}'), 'the ${names.id} feature is disabled in config/features.ts');

for (const scheme of SCHEMES) {
  test.describe(\`\${scheme} scheme\`, () => {
    test.use({ colorScheme: scheme });
    test('${names.id} renders its h1 and passes axe and the data-ui check', async ({ page, scenario, a11y, dataUi }) => {
      await scenario.goto('${names.id}');
      await reapplyScheme(page, scheme);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(${title});
      await expect(page.getByText(en.${names.camel}.empty.title)).toBeVisible();
      await a11y.expectNoViolations();
      await dataUi.expectAllStamped();
    });
  });
}
`;
  }
  return `/** The ${names.id} page: route × {loading, empty, error, populated} × {light, dark}, axe and the data-ui check. */
import { describeRouteStates } from './route-states.ts';
import { en } from './support.ts';

describeRouteStates({
  id: '${names.id}',
  title: ${title},
  region: en.${names.camel}.regionLabel,
  emptyText: en.${names.camel}.empty.title,
  errorTitle: en.${names.camel}.errorTitle,
  populatedRole: 'listitem',
});
`;
}

/** The docs/api-contract.md endpoint table row. */
export function endpointRow(options: FeatureOptions): string {
  const a = apiNames(options.names);
  return `| \`${a.endpoint}\` | \`GET\` | \`${a.path}\` | — | \`${a.data}\` | \`${a.endpoint}()\` |`;
}
