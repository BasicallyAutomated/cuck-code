/**
 * new:feature — adds a feature (a tab) end to end, ready to pass every gate as generated:
 *  - the route: ROUTE_SEGMENTS, the `shell.routes.<id>` title, the manifest in FEATURE_REGISTRY, the id in FEATURES;
 *  - src/features/<id>/: feature.ts (with a `prefetch` of the page's query), route.tsx, <Id>Page.tsx (h1 +
 *    StateView with all four states over a useQuery), queries.ts (that query's options), use-<id>.ts,
 *    <id>.module.css; the copy module src/copy/en/<id>.ts, and the same module in every `complete` language
 *    (config/locales.ts: src/copy/<lang>/<id>.ts and the tab's title in its shell.ts), English's texts marked
 *    `TODO: translate` so check:locales passes as generated and a person sees what is left to translate;
 *  - the API (unless --no-api): GET /v1/<id> in four fragments (contract, HTTP schema, mock handler, mock data)
 *    and their aggregator lines, plus the endpoint row in docs/api-contract.md;
 *  - tests: tests/unit/features/<id>/ (page states, schema ⇄ type equality) and tests/e2e/shell/<id>.spec.ts;
 *  - its card in the system map (docs/map/features/<id>.md): the hand-written Purpose, Invariants and Gotchas are a
 *    `TODO(card)` that `pnpm check:docs` rejects until they are written; its API's `gap` line in
 *    scripts/map/backend.ts. Then the derived docs are regenerated (`pnpm docs:gen`: the card's generated part, the
 *    map's indexes and graph).
 * Every edit lands at a `@gen:<name>` anchor comment; nothing is written unless all of them apply.
 *
 * Placement: the id goes at the end of FEATURES (nav order), or right after `--after <featureId>`. `--priority <n>`
 * is the manifest's navPriority (default 10, the lowest of the shipped tabs): on phones, when the tabs outnumber
 * COMPACT_NAV_MAX_TABS, the highest priorities keep a bottom-bar slot and the rest go under "More".
 *
 * Usage: pnpm new:feature <id> [--title "Tasks"] [--icon <IconName>] [--no-nav] [--no-api] [--priority <n>]
 *        [--after <featureId>]
 */
import { parseArgs } from 'node:util';
import { LOCALES } from '../../config/locales.ts';
import { ICON_NAMES } from '@cuckcode/ui/internal/Icon/names.ts';
import { out, runMain } from './lib/io.ts';
import { cardPath, scaffoldCard } from '../map/card.ts';
import { BACKEND_ANCHOR, BACKEND_FILE, backendGapLine, refreshDocs } from './lib/map.ts';
import { refreshOpenApi } from './lib/openapi.ts';
import { featureNames, GenError, type FeatureNames } from './lib/names.ts';
import { Plan } from './lib/plan.ts';
import { appendTableRow, appendToStringArray, hasAnchor, insertAtAnchor } from './lib/text.ts';
import * as tpl from './templates/feature.ts';

export const USAGE =
  'Usage: pnpm new:feature <id> [--title "Tasks"] [--icon <IconName>] [--no-nav] [--no-api] [--priority <n>] ' +
  '[--after <featureId>]';

export const FILES = {
  routePaths: 'src/app/route-paths.ts',
  shellCopy: 'src/copy/en/shell.ts',
  copyIndex: 'src/copy/en/index.ts',
  copyCore: 'src/copy/en/core.ts',
  manifests: 'src/app/features/manifests.ts',
  features: 'config/features.ts',
  endpoints: 'src/api/contract/endpoints.ts',
  contractIndex: 'src/api/contract/index.ts',
  httpBackend: 'src/api/worker/http/routes.ts',
  mockBackend: 'src/api/worker/mock/fragments.ts',
  mocksIndex: 'src/mocks/index.ts',
  apiDoc: 'docs/api-contract.md',
} as const;

const languageName = new Intl.DisplayNames(['en'], { type: 'language' });

/**
 * The catalogs a new tab's copy must reach: every `complete` language (check:locales fails on a key one misses). A
 * `partial` language falls back to English per key, so it gets nothing; `feature:remove` deletes from either.
 */
export const completeLanguages = (): readonly { readonly id: string; readonly name: string }[] =>
  LOCALES.filter((locale) => locale.status === 'complete').map((locale) => ({
    id: locale.id,
    name: languageName.of(locale.id) ?? locale.id,
  }));

const languageFiles = (language: string) => ({
  index: `src/copy/${language}/index.ts`,
  shell: `src/copy/${language}/shell.ts`,
  copy: (id: string) => `src/copy/${language}/${id}.ts`,
});

export const featureFiles = (id: string, pascal: string) => ({
  dir: `src/features/${id}`,
  manifest: `src/features/${id}/feature.ts`,
  route: `src/features/${id}/route.tsx`,
  page: `src/features/${id}/${pascal}Page.tsx`,
  hook: `src/features/${id}/use-${id}.ts`,
  queries: `src/features/${id}/queries.ts`,
  css: `src/features/${id}/${id}.module.css`,
  copy: `src/copy/en/${id}.ts`,
  contract: `src/api/contract/${id}.ts`,
  http: `src/api/worker/http/${id}.ts`,
  mock: `src/api/worker/mock/${id}.ts`,
  mockData: `src/mocks/${id}.mock.ts`,
  unitDir: `tests/unit/features/${id}`,
  pageTest: `tests/unit/features/${id}/page.test.tsx`,
  schemasTest: `tests/unit/features/${id}/schemas.test.ts`,
  e2e: `tests/e2e/shell/${id}.spec.ts`,
});

/** Route ids that exist today (keys of ROUTE_SEGMENTS). */
export function routeIds(plan: Plan): string[] {
  const text = plan.read(FILES.routePaths);
  const block = /export const ROUTE_SEGMENTS = \{([\s\S]*?)\n\} as const;/.exec(text)?.[1] ?? '';
  return [...block.matchAll(/^\s*(?:'([^']+)'|(\w+)):/gm)].map((match) => match[1] ?? match[2] ?? '');
}

export interface NewFeatureArgs {
  readonly id: string;
  readonly title?: string;
  readonly icon?: string;
  readonly nav?: boolean;
  readonly api?: boolean;
  readonly navPriority?: number;
  /** Place the id in FEATURES right after this one (default: at the end). */
  readonly after?: string;
}

/**
 * What `--icon <name>` says when the name is not an IconName: the tab icons there are (`route*`, spare generic ones
 * included), and how to add one when none fits.
 */
export function unknownIconMessage(icon: string): string {
  const tabIcons = ICON_NAMES.filter((name) => name.startsWith('route'));
  return [
    `unknown icon '${icon}'. Tab icons (packages/ui/src/Icon/names.ts): ${tabIcons.join(', ')}.`,
    'Any other IconName works too (ICON_NAMES). None fits? Add one first (a lucide glyph mapped in',
    'packages/ui/src/Icon/registry.ts): docs/recipes/add-an-icon.md, then run this again.',
  ].join('\n  ');
}

/** Plans the whole feature (throws GenError before any write when something is off). */
export function planFeature(plan: Plan, args: NewFeatureArgs): FeatureNames {
  const names = featureNames(args.id, args.title);
  const icon = args.icon ?? 'collection';
  if (!(ICON_NAMES as readonly string[]).includes(icon)) throw new GenError(unknownIconMessage(icon));
  if (routeIds(plan).includes(names.id)) throw new GenError(`route id '${names.id}' already exists in ROUTE_SEGMENTS`);
  const files = featureFiles(names.id, names.pascal);
  if (plan.exists(files.dir)) throw new GenError(`${files.dir} already exists`);
  const copyIndex = plan.read(FILES.copyIndex);
  if (new RegExp(`^\\s*${names.camel},$`, 'm').test(copyIndex)) {
    throw new GenError(`the copy catalog already has a '${names.camel}' module`);
  }
  if (new RegExp(`\\b${names.camel}\\b`).test(plan.read(FILES.manifests))) {
    throw new GenError(`${FILES.manifests} already uses the name '${names.camel}'`);
  }
  const options: tpl.FeatureOptions = {
    names,
    icon,
    nav: args.nav ?? true,
    api: args.api ?? true,
    navPriority: args.navPriority ?? 10,
  };

  // The route, its title and the manifest.
  plan.edit(FILES.routePaths, (text) =>
    insertAtAnchor(text, 'route-segments', `${names.key}: '${names.id}',`, FILES.routePaths),
  );
  plan.edit(FILES.shellCopy, (text) =>
    insertAtAnchor(text, 'route-titles', `${names.key}: '${names.title.replaceAll("'", '’')}',`, FILES.shellCopy),
  );
  plan.create(files.copy, tpl.copyModule(options));
  plan.edit(FILES.copyIndex, (text) =>
    insertAtAnchor(
      insertAtAnchor(text, 'copy-imports', `import { ${names.camel} } from './${names.id}.ts';`, FILES.copyIndex),
      'copy-modules',
      `${names.camel},`,
      FILES.copyIndex,
    ),
  );
  // Every complete language: the same module (English's texts, marked for translation) and the tab's title.
  for (const language of completeLanguages()) {
    const lf = languageFiles(language.id);
    if (plan.exists(lf.copy(names.id))) throw new GenError(`${lf.copy(names.id)} already exists`);
    plan.create(lf.copy(names.id), tpl.translationModule(options, language.name));
    plan.edit(lf.index, (text) =>
      insertAtAnchor(
        insertAtAnchor(text, 'copy-imports', `import { ${names.camel} } from './${names.id}.ts';`, lf.index),
        'copy-modules',
        `${names.camel},`,
        lf.index,
      ),
    );
    plan.edit(lf.shell, (text) => insertAtAnchor(text, 'route-titles', tpl.translatedRouteTitle(options), lf.shell));
  }
  plan.edit(FILES.manifests, (text) =>
    insertAtAnchor(
      insertAtAnchor(
        text,
        'feature-imports',
        `import { feature as ${names.camel} } from '../../features/${names.id}/feature.ts';`,
        FILES.manifests,
      ),
      'feature-registry',
      names.key === names.camel ? `${names.camel},` : `${names.key}: ${names.camel},`,
      FILES.manifests,
    ),
  );
  plan.edit(FILES.features, (text) => appendToStringArray(text, 'FEATURES', names.id, FILES.features, args.after));

  // The feature folder.
  plan.create(files.manifest, tpl.manifest(options));
  plan.create(files.route, tpl.routeModule(options));
  plan.create(files.page, tpl.page(options));
  plan.create(files.css, tpl.moduleCss(options));
  if (options.api) {
    plan.create(files.queries, tpl.queries(options));
    plan.create(files.hook, tpl.queryHook(options));
  }

  // The API: four fragments, five aggregator lines and the doc row.
  if (options.api) {
    const a = tpl.apiNames(names);
    for (const file of [files.contract, files.http, files.mock, files.mockData]) {
      if (plan.exists(file)) throw new GenError(`${file} already exists`);
    }
    plan.create(files.contract, tpl.contract(options));
    plan.create(files.http, tpl.httpFragment(options));
    plan.create(files.mock, tpl.mockFragment(options));
    plan.create(files.mockData, tpl.mockData(options));
    plan.edit(FILES.endpoints, (text) =>
      insertAtAnchor(
        insertAtAnchor(text, 'api-imports', `import { ${a.api} } from './${names.id}.ts';`, FILES.endpoints),
        'feature-apis',
        `${a.api},`,
        FILES.endpoints,
      ),
    );
    plan.edit(FILES.contractIndex, (text) =>
      insertAtAnchor(text, 'contract-exports', `export * from './${names.id}.ts';`, FILES.contractIndex),
    );
    // Both backends' fragment tables: a lazy entry each (loaded on the feature's first request).
    const apiImport = `import { ${a.api} } from '../../contract/${names.id}.ts';`;
    plan.edit(FILES.httpBackend, (text) =>
      insertAtAnchor(
        insertAtAnchor(text, 'http-imports', apiImport, FILES.httpBackend),
        'http-routes',
        `onDemand(${a.api}, async () => (await import('./${names.id}.ts')).${a.http}),`,
        FILES.httpBackend,
      ),
    );
    plan.edit(FILES.mockBackend, (text) =>
      insertAtAnchor(
        insertAtAnchor(text, 'mock-imports', apiImport, FILES.mockBackend),
        'mock-handlers',
        `onDemand(${a.api}, async () => (await import('./${names.id}.ts')).${a.mockFragment}),`,
        FILES.mockBackend,
      ),
    );
    plan.edit(FILES.mocksIndex, (text) =>
      insertAtAnchor(
        insertAtAnchor(
          text,
          'mock-data-imports',
          `import { ${a.mocks} } from './${names.id}.mock.ts';`,
          FILES.mocksIndex,
        ),
        'mock-data',
        `...${a.mocks}(),`,
        FILES.mocksIndex,
      ),
    );
    plan.edit(FILES.apiDoc, (text) => appendTableRow(text, '## Endpoints', tpl.endpointRow(options), FILES.apiDoc));
    plan.create(files.schemasTest, tpl.schemasTest(options));
    // Its backend line in the system map: a gap until the server's work is written down.
    plan.edit(BACKEND_FILE, (text) =>
      insertAtAnchor(text, BACKEND_ANCHOR, backendGapLine(a.api, names.title), BACKEND_FILE),
    );
  }

  // Its card in the system map: the hand-written block is a TODO that `pnpm check:docs` rejects until it is written.
  plan.create(cardPath(names.id), scaffoldCard(names.id, names.title));

  // Tests.
  plan.create(files.pageTest, tpl.pageTest(options));
  plan.create(files.e2e, tpl.e2eSpec(options));
  return names;
}

/** Fails early (before planning) when an aggregator lost its anchors. */
export function checkAnchors(plan: Plan): void {
  const required: readonly (readonly [string, readonly string[]])[] = [
    [FILES.routePaths, ['route-segments']],
    [FILES.shellCopy, ['route-titles']],
    [FILES.copyIndex, ['copy-imports', 'copy-modules']],
    ...completeLanguages().flatMap(({ id }) => {
      const lf = languageFiles(id);
      return [
        [lf.index, ['copy-imports', 'copy-modules']],
        [lf.shell, ['route-titles']],
      ] as const;
    }),
    [FILES.manifests, ['feature-imports', 'feature-registry']],
    [FILES.endpoints, ['api-imports', 'feature-apis']],
    [FILES.contractIndex, ['contract-exports']],
    [FILES.httpBackend, ['http-imports', 'http-routes']],
    [FILES.mockBackend, ['mock-imports', 'mock-handlers']],
    [FILES.mocksIndex, ['mock-data-imports', 'mock-data']],
    [BACKEND_FILE, [BACKEND_ANCHOR]],
  ];
  for (const [file, anchors] of required) {
    const text = plan.read(file);
    for (const anchor of anchors) {
      if (!hasAnchor(text, anchor)) throw new GenError(`${file}: the \`// @gen:${anchor}\` anchor is missing`);
    }
  }
}

async function main(argv: readonly string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      title: { type: 'string' },
      icon: { type: 'string' },
      priority: { type: 'string' },
      after: { type: 'string' },
      'no-nav': { type: 'boolean', default: false },
      'no-api': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  const [id, ...extra] = positionals;
  if (values.help || id === undefined || extra.length > 0) {
    process.stdout.write(`${USAGE}\n`);
    process.exitCode = values.help ? 0 : 1;
    return;
  }
  const priority = values.priority === undefined ? undefined : Number(values.priority);
  if (priority !== undefined && !Number.isInteger(priority)) throw new GenError('--priority takes an integer');
  const plan = new Plan();
  checkAnchors(plan);
  const names = planFeature(plan, {
    id,
    ...(values.title === undefined ? {} : { title: values.title }),
    ...(values.icon === undefined ? {} : { icon: values.icon }),
    ...(priority === undefined ? {} : { navPriority: priority }),
    ...(values.after === undefined ? {} : { after: values.after }),
    nav: !values['no-nav'],
    api: !values['no-api'],
  });
  plan.note(
    [
      `Next: open /${names.id} (pnpm dev), replace the TODOs (page purpose, contract fields + zod schema, mock data,`,
      `the translations: ${completeLanguages()
        .map(({ id }) => `src/copy/${id}/${names.id}.ts and its title in src/copy/${id}/shell.ts`)
        .join(', ')}),`,
      `write the Purpose, Invariants and Gotchas of its card (${cardPath(names.id)}),`,
      'then run the gates: pnpm verify (or the inner loop: pnpm typecheck && pnpm lint && pnpm test).',
      `Remove it again with: pnpm feature:remove ${names.id}`,
    ].join('\n'),
  );
  await plan.commit();
  await refreshOpenApi(plan.root, out);
  refreshDocs(plan.root, out);
}

if (import.meta.main) runMain('new:feature', main);
