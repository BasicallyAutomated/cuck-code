/**
 * feature:remove — deletes a feature and everything that exists only for it, generated or hand-written:
 *  - src/features/<id>/, its manifest line (src/app/features/manifests.ts), its FEATURES entry (and DEFAULT_FEATURE
 *    when it was the default), its ROUTE_SEGMENTS key and `shell.routes.<id>` title, its copy module;
 *  - its API: the four fragments (contract, HTTP schema, mock handler, mock data), their aggregator lines and its
 *    rows in docs/api-contract.md's endpoint table;
 *  - its workbench modules (config/workbench.ts entries tagged `@feature <id>`); removing the Lab or the admin
 *    console places the modules that were there on their owners' pages (`'owner'`);
 *  - its size and lab vitals budgets; its capability group in config/capabilities.ts (the group keyed by its id in
 *    camelCase, or whose JSDoc says `@feature <id>`), unless code outside the feature reads it (a shared group, like
 *    the coding workspace's `code`: it stays, and the note lists the readers);
 *  - its doc passages: lines and blocks tagged `<!-- feature: <id> -->` and files tagged `<!-- feature-file: <id> -->`
 *    in docs/, AGENTS.md and README.md (scripts/lib/doc-features.ts), listed as it goes;
 *  - its help articles: help/*.md whose `features:` names only it go; the others drop its id, and `related:` stops
 *    naming the articles that went;
 *  Its tab icon stays: icons are UI-library vocabulary (packages/ui/src/Icon/names.ts) a later tab may reuse, and keeping
 *  them keeps the gallery's icon sheet (and its screenshot baselines) unchanged.
 *  - its tests: tests/unit/features/<id>/ and tests/e2e/shell/<id>.spec.ts (+ <id>.*.spec.ts);
 *  - its system-map card (docs/map/features/<id>.md, a feature-file doc) and its API's line in scripts/map/backend.ts;
 *    then the derived docs are regenerated (`pnpm docs:gen`), so the map's indexes and the interaction graph lose the
 *    tab and its edges.
 * Before writing anything it checks that no remaining code imports a deleted file or names the feature's route,
 * copy or icon; if some does, it lists those lines and changes nothing.
 *
 * Settings is a core surface: refused. Chat is the app's core feature: refused unless --force, and even then its
 * API, route segment and copy stay (core code depends on them). An API that other code still calls (`api.<endpoint>(`
 * outside the feature's own files: the chat canvas saves documents through the documents API) stays too: its four
 * fragments, aggregator lines and doc rows are kept, and the note says who uses it.
 *
 * Usage: pnpm feature:remove <id> [--force]
 */
import { parseArgs } from 'node:util';
import { featureFiles, FILES, routeIds } from './new-feature.ts';
import { camelCase, featureNames, GenError } from './lib/names.ts';
import { out, runMain } from './lib/io.ts';
import { BACKEND_FILE, pruneBackendChecklists, refreshDocs, removeBackendEntry } from './lib/map.ts';
import { refreshOpenApi } from './lib/openapi.ts';
import { lineRanges, stripFeature } from '../lib/doc-features.ts';
import { globRegExp, isGlob, QUARANTINE_FILE } from '../lib/flaky.ts';
import { Plan } from './lib/plan.ts';
import { refreshWorkbenchRegion, sentHome, withoutFeatureModules, WORKBENCH_FILE } from './lib/workbench.ts';
import { danglingImports, references } from './lib/refs.ts';
import {
  endpointIdsOf,
  isListEntryOf,
  removeFromStringArray,
  removeImportsFrom,
  removeLazyEntry,
  removeLines,
  removeTableRows,
  stringArrayItems,
} from './lib/text.ts';

export const USAGE = 'Usage: pnpm feature:remove <id> [--force]';

const BUDGETS_FILE = 'config/budgets.ts';
const CAPABILITIES_FILE = 'config/capabilities.ts';
/** Prose outside docs/ that feature:remove also strips of the feature's tagged passages. */
const ROOT_DOCS = ['AGENTS.md', 'README.md'];

/** One top-level group of CAPABILITIES: its key, the feature its JSDoc names (`@feature <id>`), its line span. */
export interface CapabilityGroup {
  readonly key: string;
  readonly feature: string | null;
  /** 0-based first line (its JSDoc's first line, if any) and last line, inclusive. */
  readonly from: number;
  readonly to: number;
}

/** The groups of `export const CAPABILITIES = { … } as const;` (two-space entries, optional JSDoc above each). */
export function capabilityGroups(text: string): CapabilityGroup[] {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.startsWith('export const CAPABILITIES = {'));
  const groups: CapabilityGroup[] = [];
  let doc: number | null = null;
  for (let index = start + 1; start >= 0 && index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (line.startsWith('}')) break;
    if (line.startsWith('  /**')) {
      doc = index;
      continue;
    }
    const key = /^ {2}(\w+): /.exec(line)?.[1];
    if (key === undefined) continue;
    let to = index;
    if (line.trimEnd().endsWith('{')) {
      while (to < lines.length && lines[to] !== '  },') to += 1;
    }
    const docText = doc === null ? '' : lines.slice(doc, index).join('\n');
    // The group's own tag is a line of its JSDoc (` * @feature <id>`); one inside a switch's bullet names that switch's tab.
    groups.push({
      key,
      feature: /^\s*\*\s*@feature\s+([\w-]+)\s*$/m.exec(docText)?.[1] ?? null,
      from: doc ?? index,
      to,
    });
    doc = null;
    index = to;
  }
  return groups;
}

/** The groups a feature owns: keyed by its id (camelCase) or tagged `@feature <id>`. */
export function ownedGroups(text: string, id: string): CapabilityGroup[] {
  const camel = camelCase(id);
  return capabilityGroups(text).filter(
    (group) => group.feature === id || (group.feature === null && group.key === camel),
  );
}

/** Feature-owned tests beyond the conventional places (chat predates the convention). */
const EXTRA_TEST_DIRS: Readonly<Record<string, readonly string[]>> = {
  chat: ['tests/unit/chat', 'tests/browser/chat', 'tests/e2e/chat'],
  // The code module's browser walk against the real server (its own Playwright config): it reads the tab's copy. The
  // crew and phone walks (A2.7, A2.38) and blame's transcript (A2.30) are the Code tab's browser tests. The three
  // server tests drive the tab's own modules against the real server: its terminal link (A1.12), its workspace
  // backend (A1.11) and its composer's `#` notes (A2.17).
  code: [
    'tests/e2e/code-walk',
    // The agent's browser test against the real server (A2.3): its config extends the walk's, its runner starts it.
    // The stand-in vendor (code.agent-real.vendor.ts) stays: the engine's verify uses it too.
    'tests/e2e/code.agent-real.config.ts',
    'tests/e2e/code.agent-real.run.ts',
    // People editing a shared file (A4g.10): the editor on a shared copy and its dialog, the real-server e2e's config.
    'tests/browser/co-edit',
    'tests/e2e/co-edit',
    'tests/browser/crew',
    'tests/browser/git',
    'server/features/code/terminal-resume.test.ts',
    'server/features/code/workspace-conformance.test.ts',
    'server/features/tools/verify-session-tools.test.ts',
    // W3 round 2's Code-tab panels and views, tested outside the conventional places: the done and documents panels
    // (A2b.2, A2b.3), automations (A2b.5), SSH targets (A6.1), the supervisor's chip (A2b.8), the subagent timeline (A2b.11), the task
    // review view (A2b.10) and working together, forks and starters (cc46).
    'tests/browser/automations',
    'tests/browser/done',
    'tests/browser/ssh-targets',
    'tests/browser/supervisor',
    'tests/browser/timeline',
    'tests/unit/features/task-review',
    'tests/unit/work-together',
    // Best-of-N's attempt cards (A5.9).
    'tests/unit/best-of-n',
    // W3 round 4's progress board panel (A2b.18): its walk renders the tab's progress views.
    'tests/browser/progress',
    // W3 round 5's tests-first approval card (A5.10): its four states render the tab's TestsFirstCard.
    'tests/unit/tests-first/card.test.tsx',
    // The three-machine multiplayer proof (A4.6): its "watched live" capture drives the tab's topology view, and the
    // run and the PC worker are only reached through it.
    'scripts/verify/multiplayer-3m.ts',
    'server/features/runs/verify/multiplayer-3m.ts',
    'server/features/runs/verify/multiplayer-3m-live.ts',
    'server/features/runs/verify/multiplayer-3m-pc.ts',
  ],
  // Lab › Models' routing ladder editor walk (A2.39) renders the lab's ModelsView.
  // Its Evaluations and Learned routing sections' four states (A4b.10).
  lab: ['tests/browser/ladder', 'tests/unit/evaluations/view.test.tsx'],
  // The inbox's ask_human row at desktop and phone width (A4e.2) renders the attention page's InboxView.
  attention: ['tests/browser/attention'],
  // The design walk (A2.40) visits the Agents and Approvals tabs and reads the approvals mock: it goes with either.
  agents: ['tests/e2e/ui-walk'],
  approvals: ['tests/e2e/ui-walk'],
};

/** Removes the import from `specifier` in `file` and every list entry that used the names it bound. */
function unlink(plan: Plan, file: string, specifier: string): void {
  plan.edit(file, (text) => {
    const { text: without, names } = removeImportsFrom(text, specifier);
    let result = without;
    for (const name of names) {
      result = removeLines(result, (line) => isListEntryOf(line, name)).text;
      const code = result.split('\n').filter((line) => !/^\s*(?:\/\/|\/?\*)/.test(line));
      if (code.some((line) => new RegExp(`\\b${name}\\b`).test(line))) {
        throw new GenError(`${file} still uses '${name}' (from '${specifier}') beyond a list entry: remove it by hand`);
      }
    }
    return result;
  });
}

/**
 * Deletes a feature's entry from a backend's fragment table (src/api/worker/{http/routes,mock/fragments}.ts): its
 * on-demand entry, then its contract API's import (a core entry, imported statically, goes like any list entry).
 */
function dropFragment(plan: Plan, file: string, id: string): void {
  plan.edit(file, (text) => removeLazyEntry(text, `./${id}.ts`, file).text);
  unlink(plan, file, `./${id}.ts`);
  unlink(plan, file, `../../contract/${id}.ts`);
}

/** Applies `change` to the text between the line matching `start` and the next line equal to `end`. */
function inBlock(text: string, start: RegExp, end: string, file: string, change: (block: string) => string): string {
  const lines = text.split('\n');
  const from = lines.findIndex((line) => start.test(line));
  const to = lines.findIndex((line, index) => index > from && line === end);
  if (from < 0 || to < 0) throw new GenError(`${file}: cannot find the block starting ${String(start)}`);
  const block = change(lines.slice(from + 1, to).join('\n'));
  return [...lines.slice(0, from + 1), ...(block === '' ? [] : block.split('\n')), ...lines.slice(to)].join('\n');
}

const keyLine = (id: string) => {
  const pattern = new RegExp(`^\\s*(?:${id}|'${id}'):\\s`);
  return (line: string): boolean => pattern.test(line);
};

export interface RemoveFeatureArgs {
  readonly id: string;
  readonly force?: boolean;
}

export function planRemoval(plan: Plan, { id, force = false }: RemoveFeatureArgs): void {
  const names = featureNames(id);
  if (id === 'settings') throw new GenError('settings is a core surface (the settings dialog): it cannot be removed');
  if (id === 'gallery') throw new GenError('the gallery is a core dev surface, not a feature');
  if (id === 'chat' && !force) {
    throw new GenError('chat is the core feature (conversations, streaming, markdown): pass --force to remove its UI');
  }
  const files = featureFiles(id, names.pascal);
  const known = routeIds(plan).includes(id) || plan.exists(files.dir);
  if (!known) throw new GenError(`no feature '${id}' (not in ROUTE_SEGMENTS, no ${files.dir}/)`);
  const core = id === 'chat';

  // What the feature declared, read before its files go.
  const endpointIds = plan.exists(files.contract) && !core ? endpointIdsOf(plan.read(files.contract)) : [];
  // Read before anything is planned: the feature's own files (folder, tests, API fragments) do not count.
  // Its e2e specs: <id>.spec.ts and <id>.<part>.spec.ts (agents.settings.spec.ts), all removed below.
  const specs = plan.files(['tests/e2e'], (rel) => new RegExp(`/${id}(?:\\.[\\w-]+)?\\.spec\\.ts$`).test(rel));
  const own = [
    files.dir,
    files.unitDir,
    files.e2e,
    ...specs,
    ...(EXTRA_TEST_DIRS[id] ?? []),
    files.contract,
    files.http,
    files.mock,
    files.mockData,
  ];
  const isOwnFile = (rel: string): boolean => own.some((path) => rel === path || rel.startsWith(`${path}/`));
  const apiUsers = [
    ...sharedApiUsers(plan, endpointIds, isOwnFile),
    ...(plan.exists(files.contract) && !core ? serverTypeUsers(plan, plan.read(files.contract), isOwnFile) : []),
  ];
  const keepApi = apiUsers.length > 0;
  // Other catalogs its manifest's `copy` loads (the fleet tab's Machines panel, src/copy/en/machines.ts) are its own
  // too, unless another tab's manifest loads one as well: read before its folder goes.
  const extraCopy = core ? [] : extraCopyModules(plan, id, files.dir);

  // The feature folder, its manifest line and its FEATURES entry.
  plan.remove(files.dir);
  unlink(plan, FILES.manifests, `../../features/${id}/feature.ts`);
  plan.edit(FILES.features, (text) => {
    let result = removeFromStringArray(text, 'FEATURES', id, FILES.features);
    const preferred = /export const DEFAULT_FEATURE: PageRouteId = '([^']+)';/.exec(result)?.[1];
    if (preferred === id) {
      const next = stringArrayItems(result, 'FEATURES', FILES.features)[0];
      if (next === undefined) throw new GenError(`${id} is the last feature: an app needs at least one`);
      result = result.replace(`DEFAULT_FEATURE: PageRouteId = '${id}'`, `DEFAULT_FEATURE: PageRouteId = '${next}'`);
      plan.note(`DEFAULT_FEATURE was '${id}': it is now '${next}' (config/features.ts).`);
    }
    return result;
  });
  // Its workbench modules (config/workbench.ts entries tagged `@feature <id>`); a removed host's modules go home.
  if (plan.exists(WORKBENCH_FILE)) {
    plan.edit(WORKBENCH_FILE, (text) => {
      const own = withoutFeatureModules(text, id);
      if (own.ids.length > 0) plan.note(`${WORKBENCH_FILE}: removed its modules ${own.ids.join(', ')}.`);
      if (id !== 'lab' && id !== 'admin') return own.text;
      const home = sentHome(own.text, id);
      if (home.ids.length > 0) {
        plan.note(`${WORKBENCH_FILE}: ${home.ids.join(', ')} were placed '${id}': now 'owner' (their owners' pages).`);
      }
      return home.text;
    });
    refreshWorkbenchRegion(plan);
  }
  plan.edit(BUDGETS_FILE, (text) =>
    inBlock(
      removeLines(text, (line) => line.includes(`'src/features/${id}/`)).text,
      /^export const VITALS_BUDGETS\b/,
      '};',
      BUDGETS_FILE,
      (block) => removeLines(block, keyLine(id)).text,
    ),
  );

  if (!core) {
    // The route segment, its title and the copy module.
    plan.edit(FILES.routePaths, (text) =>
      inBlock(
        text,
        /^export const ROUTE_SEGMENTS = \{$/,
        '} as const;',
        FILES.routePaths,
        (block) => removeLines(block, keyLine(id)).text,
      ),
    );
    plan.edit(FILES.shellCopy, (text) =>
      inBlock(text, /^ {2}routes: \{$/, '  },', FILES.shellCopy, (block) => removeLines(block, keyLine(id)).text),
    );
    // A tab whose manifest shows some of its strings at start-up has them in <id>.manifest.ts (src/copy/en/core.ts),
    // merged with the rest of its namespace in the complete catalog.
    const manifestCopy = `src/copy/en/${id}.manifest.ts`;
    if (plan.exists(manifestCopy)) {
      const merged = new RegExp(`^\\s*${camelCase(id)}: mergeCatalog\\(`);
      plan.edit(FILES.copyIndex, (text) => {
        const without = removeLines(text, (line) => merged.test(line)).text;
        // The last merged tab gone (a chat-only app): the helper's import goes too.
        return without.includes('mergeCatalog(') ? without : removeImportsFrom(without, '../merge.ts').text;
      });
      plan.remove(manifestCopy);
      unlink(plan, FILES.copyCore, `./${id}.manifest.ts`);
    }
    for (const name of [id, ...extraCopy]) {
      plan.remove(`src/copy/en/${name}.ts`);
      unlink(plan, FILES.copyIndex, `./${name}.ts`);
    }
    if (extraCopy.length > 0)
      plan.note(`${id}: its manifest also loaded the ${extraCopy.join(', ')} catalog(s): removed.`);
    // Its translations (config/locales.ts): each language's module and its tab title.
    for (const index of plan.files(['src/copy'], (rel) => /^src\/copy\/(?!en\/)[\w-]+\/index\.ts$/.test(rel))) {
      const dir = index.slice(0, -'/index.ts'.length);
      for (const name of [id, ...extraCopy]) {
        if (plan.exists(`${dir}/${name}.ts`)) {
          plan.remove(`${dir}/${name}.ts`);
          unlink(plan, index, `./${name}.ts`);
        }
      }
      if (plan.exists(`${dir}/shell.ts`) && /^ {2}routes: \{$/m.test(plan.read(`${dir}/shell.ts`))) {
        plan.edit(`${dir}/shell.ts`, (text) =>
          inBlock(text, /^ {2}routes: \{$/, '  },', `${dir}/shell.ts`, (block) => removeLines(block, keyLine(id)).text),
        );
      }
    }

    if (keepApi) {
      plan.note(
        `${id}: its API stays (contract, HTTP schema, mock handler and data), because other code calls it or the server names its types:\n  ` +
          apiUsers.join('\n  '),
      );
    } else {
      // The API: four fragments and their aggregator lines.
      for (const file of [files.contract, files.http, files.mock, files.mockData]) plan.remove(file);
      unlink(plan, FILES.endpoints, `./${id}.ts`);
      unlink(plan, FILES.contractIndex, `./${id}.ts`);
      dropFragment(plan, FILES.httpBackend, id);
      dropFragment(plan, FILES.mockBackend, id);
      unlink(plan, FILES.mocksIndex, `./${id}.mock.ts`);
      // Its backend conformance probes, if it has any (scripts/check-backend/probes/<id>.ts).
      const probes = `scripts/check-backend/probes/${id}.ts`;
      if (plan.exists(probes)) {
        plan.remove(probes);
        unlink(plan, 'scripts/check-backend/probes/index.ts', `./${id}.ts`);
      }
      plan.edit(FILES.apiDoc, (text) =>
        endpointIds.reduce((result, endpoint) => removeTableRows(result, endpoint).text, text),
      );
      // Its line in the system map's backend checklists.
      if (plan.exists(BACKEND_FILE)) plan.edit(BACKEND_FILE, (text) => removeBackendEntry(text, `${names.camel}Api`));
    }
  } else {
    plan.note('chat: its API, route segment, `shell.routes.chat` and copy module stay (core code depends on them).');
  }

  // Its capability group (chat's stay: core code reads them). A group other code still reads stays too, like a
  // shared API (the chat reads `apps`): only the tab goes, and the note says who reads it.
  const owned = core ? [] : ownedGroups(plan.read(CAPABILITIES_FILE), id);
  const readersOf = (key: string): string[] => references(plan, [groupRead(key)], isOwnFile);
  const groups = owned.filter((group) => readersOf(group.key).length === 0);
  for (const group of owned.filter((candidate) => !groups.includes(candidate))) {
    plan.note(
      `config/capabilities.ts: the '${group.key}' group stays, because other code reads it:\n  ` +
        readersOf(group.key).join('\n  '),
    );
  }
  if (groups.length > 0) {
    plan.edit(CAPABILITIES_FILE, (text) => {
      const lines = text.split('\n');
      const drop = new Set(groups.flatMap((group) => range(group.from, group.to)));
      return lines.filter((_line, index) => !drop.has(index)).join('\n');
    });
    plan.note(`config/capabilities.ts: removed the ${groups.map((group) => `'${group.key}'`).join(', ')} group.`);
  }

  // Tests.
  plan.remove(files.unitDir);
  for (const spec of specs) plan.remove(spec);
  for (const dir of EXTRA_TEST_DIRS[id] ?? []) plan.remove(dir);
  // The flaky-test quarantine: an entry naming a test file that went goes with it (the quarantine's own check,
  // scripts/flaky-quarantine.test.ts, refuses an entry whose file does not exist).
  if (plan.exists(QUARANTINE_FILE)) {
    plan.edit(QUARANTINE_FILE, (text) => {
      const pruned = withoutMissingFiles(text, (file) => plan.exists(file));
      if (pruned.ids.length > 0) plan.note(`${QUARANTINE_FILE}: removed the entries ${pruned.ids.join(', ')}.`);
      return pruned.text;
    });
  }

  // Nothing left may import what is gone or name the feature's route, copy or icon.
  const groupReads = groups.map((group) => groupRead(group.key));
  const problems = [
    ...danglingImports(plan),
    ...references(plan, core ? [] : [...leftoverPatterns(id, keepApi), ...extraCopy.map(copyRead), ...groupReads]),
  ];
  if (problems.length > 0) {
    throw new GenError(
      `removing '${id}' would leave references behind; nothing was changed. Make these derive from config ` +
        `(config/features.ts) or move them into the feature's own files, then run it again:\n  ${problems.join('\n  ')}`,
    );
  }
  // Docs: the feature's tagged passages go (scripts/lib/doc-features.ts); untagged lines naming its files are listed.
  const docFiles = [
    ...plan.files(['docs'], (rel) => rel.endsWith('.md')),
    ...ROOT_DOCS.filter((rel) => plan.exists(rel)),
  ];
  const stripped: string[] = [];
  for (const file of docFiles) {
    const { text, removed } = stripFeature(plan.read(file), id, file);
    if (text === null) {
      plan.remove(file);
      stripped.push(`  ${file} (the whole file: tagged feature-file)`);
    } else if (removed.length > 0) {
      plan.edit(file, () => text);
      stripped.push(`  ${file}: lines ${lineRanges(removed)}`);
    }
  }
  // A shared API stays, but the checklists in the tab's own docs went with them.
  const deletedDocs = docFiles.filter((file) => !plan.exists(file));
  if (plan.exists(BACKEND_FILE)) plan.edit(BACKEND_FILE, (text) => pruneBackendChecklists(text, deletedDocs));
  const quarantined = pruneQuarantine(plan);
  // Help articles (help/*.md): one only about this feature goes; one about others too drops it from `features:`;
  // `related:` stops naming the articles that went. (The app already hides an article whose features none ship.)
  const helpNotes = removeHelpArticles(plan, id);
  const docs = docFiles
    .filter((file) => plan.exists(file))
    .flatMap((file) =>
      plan
        .read(file)
        .split('\n')
        .flatMap((line, index) =>
          line.includes(`src/features/${id}/`) || line.includes(`src/mocks/${id}.mock.ts`)
            ? [`  ${file}:${String(index + 1)}`]
            : [],
        ),
    );
  plan.note(
    [
      ...(stripped.length > 0
        ? [`Removed the doc passages tagged '${id}' (<!-- feature: ${id} -->):`, ...stripped]
        : []),
      ...helpNotes,
      ...quarantined,
      ...(docs.length > 0
        ? [
            `These doc lines still name ${id}'s files: rewrite them for a feature you kept, or tag them ` +
              `(<!-- feature: ${id} -->) so the next removal takes them. pnpm check:docs fails on bible/recipe ones:`,
            ...docs,
          ]
        : []),
      `Prose may still describe '${id}' without naming a file: grep -rni ${id} docs README.md AGENTS.md.`,
      'Size budgets need no edit: each route is budgeted by what it loads (its chunk and the shared chunks it ' +
        'loads), which removing a tab does not grow (scripts/check-size.ts).',
      'Then run the gates: pnpm verify (inner loop: pnpm typecheck && pnpm lint && pnpm test).',
    ].join('\n'),
  );
}

/** Whether the test file an entry names (a path, or a glob) is still in the tree after the plan. */
function stillThere(plan: Plan, file: string): boolean {
  if (!isGlob(file)) return plan.exists(file);
  const pattern = globRegExp(file);
  const dir = file.slice(0, file.search(/[*?]/)).replace(/\/?[^/]*$/, '');
  return dir === '' || plan.files([dir], (rel) => pattern.test(rel)).length > 0;
}

/** The flaky-test quarantine names test files: an entry whose file went with the feature goes too (its test is gone). */
function pruneQuarantine(plan: Plan): string[] {
  if (!plan.exists(QUARANTINE_FILE)) return [];
  const doc = JSON.parse(plan.read(QUARANTINE_FILE)) as { entries?: { id: string; file: string }[] };
  const gone = (doc.entries ?? []).filter((entry) => !stillThere(plan, entry.file));
  if (gone.length === 0) return [];
  doc.entries = (doc.entries ?? []).filter((entry) => !gone.includes(entry));
  plan.edit(QUARANTINE_FILE, () => `${JSON.stringify(doc, null, 2)}\n`);
  return [`${QUARANTINE_FILE}: removed ${gone.map((entry) => `'${entry.id}'`).join(', ')} (their test files went).`];
}

/**
 * The quarantine file's text without the entries whose `file` is a plain path that `exists` denies (a glob entry
 * stays: it names no one file), and the ids removed. Unchanged text when nothing goes.
 */
export function withoutMissingFiles(
  text: string,
  exists: (file: string) => boolean,
): { readonly text: string; readonly ids: readonly string[] } {
  const doc = JSON.parse(text) as { entries?: unknown };
  if (!Array.isArray(doc.entries)) return { text, ids: [] };
  const ids: string[] = [];
  const kept = doc.entries.filter((entry: unknown) => {
    const { id, file } = (entry ?? {}) as { id?: unknown; file?: unknown };
    if (typeof file !== 'string' || isGlob(file) || exists(file)) return true;
    ids.push(typeof id === 'string' ? id : file);
    return false;
  });
  if (ids.length === 0) return { text, ids };
  return { text: `${JSON.stringify({ ...doc, entries: kept }, null, 2)}\n`, ids };
}

const HELP_DIR = 'help';

/** A comma-separated front-matter list (`features: a, b`), or null when the article has no such line. */
function frontMatterList(text: string, key: string): string[] | null {
  const match = new RegExp(`^${key}:(.*)$`, 'm').exec(frontMatter(text));
  if (match === null) return null;
  return (match[1] ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
}

/** The article's front matter block (between the first two `---` lines), or '' without one. */
function frontMatter(text: string): string {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  return match?.[1] ?? '';
}

/** `text` with its front-matter `key:` list set to `items` (the line goes when the list empties). */
function withFrontMatterList(text: string, key: string, items: readonly string[]): string {
  const head = frontMatter(text);
  const line = new RegExp(`^${key}:.*(?:\r?\n|$)`, 'm');
  const next = items.length === 0 ? head.replace(line, '') : head.replace(line, `${key}: ${items.join(', ')}\n`);
  return text.replace(head, next.replace(/\n$/, ''));
}

/** Help articles of a removed feature: removes or edits them through `plan`; answers the note lines. */
function removeHelpArticles(plan: Plan, id: string): string[] {
  const files = plan.files([HELP_DIR], (rel) => rel.endsWith('.md'));
  const gone: string[] = [];
  const edited: string[] = [];
  for (const file of files) {
    const features = frontMatterList(plan.read(file), 'features');
    if (!features?.includes(id)) continue;
    const rest = features.filter((feature) => feature !== id);
    if (rest.length === 0) {
      plan.remove(file);
      gone.push(file);
    } else {
      plan.edit(file, (text) => withFrontMatterList(text, 'features', rest));
      edited.push(file);
    }
  }
  const goneIds = new Set(gone.map((file) => file.slice(file.lastIndexOf('/') + 1, -'.md'.length)));
  if (goneIds.size > 0) {
    for (const file of files.filter((rel) => plan.exists(rel))) {
      const related = frontMatterList(plan.read(file), 'related');
      if (!related?.some((item) => goneIds.has(item))) continue;
      plan.edit(file, (text) =>
        withFrontMatterList(
          text,
          'related',
          related.filter((item) => !goneIds.has(item)),
        ),
      );
      if (!edited.includes(file)) edited.push(file);
    }
  }
  if (gone.length === 0 && edited.length === 0) return [];
  return [
    `Help articles (${HELP_DIR}/): removed the ones only about '${id}', and its name from the others:`,
    ...gone.map((file) => `  ${file} (removed)`),
    ...edited.map((file) => `  ${file}`),
  ];
}

/** A read of the copy namespace `name` in code (`t('name.…')`). */
const copyRead = (name: string): RegExp => new RegExp(`\\bt\\('${camelCase(name)}\\.`);

/**
 * The catalogs a feature's manifest loads besides its own (`import('../../copy/en/<name>.ts')` in its feature.ts,
 * as the fleet tab loads the Machines panel's), less any another feature's manifest loads too.
 */
function extraCopyModules(plan: Plan, id: string, dir: string): string[] {
  const loaded = (file: string): string[] =>
    plan.exists(file)
      ? [...plan.read(file).matchAll(/import\('\.\.\/\.\.\/copy\/en\/([\w-]+)\.ts'\)/g)].map((match) => match[1] ?? '')
      : [];
  const others = new Set(
    plan
      .files(['src/features'], (rel) => /^src\/features\/[\w-]+\/feature\.ts$/.test(rel) && !rel.startsWith(`${dir}/`))
      .flatMap(loaded),
  );
  return [...new Set(loaded(`${dir}/feature.ts`))].filter((name) => name !== id && name !== '' && !others.has(name));
}

/** A read of the capability group `key` in code (`CAPABILITIES.key`, `CAPABILITIES['key']`). */
const groupRead = (key: string): RegExp => new RegExp(`\\bCAPABILITIES(?:\\.${key}\\b|\\['${key}'\\])`);

const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, index) => from + index);

/** Code that would no longer compile once the route, copy module and API (unless it stays) are gone. */
function leftoverPatterns(id: string, keepApi: boolean): RegExp[] {
  const camel = camelCase(id);
  const quoted = `(?:\\.${camel}\\b|\\['${id}'\\])`;
  return [
    new RegExp(`shell\\.routes${quoted}`),
    new RegExp(`'shell\\.routes\\.${id}'`),
    new RegExp(`\\ben${quoted}`),
    new RegExp(`\\bt\\('${camel}\\.`),
    new RegExp(`paths\\.route\\('${id}'\\)`),
    ...(keepApi ? [] : [new RegExp(`\\b${camel}Api\\b`)]),
  ];
}

/**
 * `file:line: text` for each call of the feature's API (`api.<endpointId>(`) in code that stays: an API something
 * else builds on is shared, so removing the tab keeps it.
 */
function sharedApiUsers(plan: Plan, endpointIds: readonly string[], own: (rel: string) => boolean): string[] {
  if (endpointIds.length === 0) return [];
  return references(plan, [new RegExp(`\\bapi\\.(?:${endpointIds.join('|')})\\(`)], own);
}

/**
 * `file:line: text` for each line of the reference backend (server/) that names a type the feature's contract
 * exports. The server serves the API whether or not the app ships the tab, and it imports those types through the
 * contract's index, which the dangling-import check cannot see: so the API stays, as it does for a caller.
 */
function serverTypeUsers(plan: Plan, contract: string, own: (rel: string) => boolean): string[] {
  const names = [...contract.matchAll(/^export (?:declare )?(?:interface|type|const|function|enum|class) (\w+)/gm)]
    .map((match) => match[1] ?? '')
    .filter((name) => name !== '');
  if (names.length === 0) return [];
  const viaContract = (rel: string): boolean => plan.read(rel).includes('/api/contract/');
  return references(
    plan,
    [new RegExp(`\\b(?:${names.join('|')})\\b`)],
    (rel) => !rel.startsWith('server/') || own(rel) || !viaContract(rel),
  );
}

async function main(argv: readonly string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { force: { type: 'boolean', default: false }, help: { type: 'boolean', default: false } },
  });
  const [id, ...extra] = positionals;
  if (values.help || id === undefined || extra.length > 0) {
    process.stdout.write(`${USAGE}\n`);
    process.exitCode = values.help ? 0 : 1;
    return;
  }
  const plan = new Plan();
  planRemoval(plan, { id, force: values.force });
  await plan.commit();
  await refreshOpenApi(plan.root, out);
  // The map: its indexes and the other cards lose the tab and its edges (its own card went with its tagged docs).
  refreshDocs(plan.root, out);
}

if (import.meta.main) runMain('feature:remove', main);
