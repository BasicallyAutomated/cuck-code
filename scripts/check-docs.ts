/**
 * check-docs — every reference in the design bible (docs/design-bible/**.md), the recipes (docs/recipes/**.md),
 * docs/coding-standards.md and docs/coding-architecture.md must exist, so an agent that follows them literally never reaches for a token,
 * component, file or script that is not there.
 *
 * Checked, outside fenced code blocks:
 *  - inline code spans:
 *      `--token`          a generated brand token (tokenNames); `--color-chart-<n>` / `--radius-*` = any token with
 *                         that prefix. Only names in a token family are checked, so CLI flags (`--check`) pass,
 *                         and so does a bare family name (`--icon`, a flag of `pnpm new:feature`);
 *      `src/…` paths      (also brand/ scripts/ tools/ config/ docs/ tests/ packages/ server/): the file or directory
 *                         exists; a path is checked up to its first placeholder segment (`<id>`, `*`, `{a,b}`);
 *      `pnpm <script>`    a package.json script (or a pnpm built-in: install, add, exec, dlx);
 *      `Name`, `<Name …>`, `NAME_CONST`, `fn()`: an identifier exported by some module under src/, brand/, tools/,
 *                         config/, scripts/, packages/ or server/ (component names, hooks, constants, types);
 *  - enforcement tags: `[lint: a, b]` → ESLint rules or config blocks, `[stylelint: a]` → Stylelint rules,
 *    `[test: path]` → the path exists;
 *  - relative markdown links: the target file exists.
 * A line containing `(planned)` is skipped entirely: use it for what a later wave will add. Passages tagged for a
 * feature that is not in config/features.ts (`<!-- feature: <id> -->`, scripts/lib/doc-features.ts) are skipped
 * too: they name files `pnpm feature:remove` deletes along with them.
 *
 * Coverage: every value export of the UI kits (`packages/ui/src/index.ts`, `packages/chat-ui/src/index.ts`: components, hooks, helpers) MUST be named in a
 * backticked span of a table row in docs/design-bible/08-components.md, so the "need X → use Y" tables never fall
 * behind the library. Types (`export *`, `export type`) are not listed.
 *
 * Workbench modules: every entry of config/workbench.ts MUST say what the module is (its JSDoc) and name its owner
 * (`@feature <id>`, a feature in config/features.ts), so the design bible's generated table of modules
 * (`pnpm docs:gen`) documents each one and `pnpm feature:remove` finds its lines.
 *
 * Usage: node scripts/check-docs.ts
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { tokenNames } from '../tools/vite-plugin-brand/tokens.ts';
import { FEATURES } from '../config/features.ts';
import { bibleFiles } from './docs-gen.ts';
import { moduleSummary, WORKBENCH_FILE, workbenchEntries } from './gen/lib/workbench.ts';
import { lineFeatures } from './lib/doc-features.ts';
import { loadBrand } from './lib/load-brand.ts';
import { REPO_ROOT } from './lib/paths.ts';
import { AGENTS_FILE, mapFindings } from './map/gate.ts';
import { isNeverShip, TERMS_FILE } from './private-infra.ts';

export const PLANNED_MARKER = '(planned)';

/** The checked docs besides the bible: the recipes and the coding standards. */
export const RECIPES_DIR = 'docs/recipes';
export const CODING_STANDARDS = 'docs/coding-standards.md';
/** The coding workspace's architecture (protocol, security model): it names files, tools and scripts too. */
export const CODING_ARCHITECTURE = 'docs/coding-architecture.md';

/** The UI library's public index, and the bible chapter whose tables must name each of its value exports. */
export const UI_INDEX = 'packages/ui/src/index.ts';
/** Every kit index the chapter covers: the IDE kit and the chat kit (@cuckcode/ui, @cuckcode/chat-ui). */
export const UI_INDEXES = [UI_INDEX, 'packages/chat-ui/src/index.ts'] as const;
export const COMPONENTS_CHAPTER = 'docs/design-bible/08-components.md';

/** Every checked markdown file: the bible, the recipes and the coding standards (absolute paths, sorted per group). */
export function checkedFiles(root: string = REPO_ROOT): string[] {
  const recipes = path.join(root, RECIPES_DIR);
  const recipeFiles = existsSync(recipes)
    ? readdirSync(recipes, { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.md'))
        .sort()
        .map((file) => path.join(recipes, file))
    : [];
  const standards = path.join(root, CODING_STANDARDS);
  const architecture = path.join(root, CODING_ARCHITECTURE);
  const agents = path.join(root, AGENTS_FILE);
  return [
    ...bibleFiles(root),
    ...recipeFiles,
    ...(existsSync(standards) ? [standards] : []),
    ...(existsSync(architecture) ? [architecture] : []),
    ...(existsSync(agents) ? [agents] : []),
    ...HANDOFF_DOCS.flatMap((dir) => markdownFiles(path.join(root, dir))),
  ];
}

/**
 * The architecture pages name internal functions, methods and browser APIs by design (how the runtime works, not what
 * to import), so their code spans are checked for paths, scripts and tokens but not for exported names.
 */
export const identifiersExempt = (file: string): boolean => /(?:^|[\\/])docs[\\/]architecture[\\/]/.test(file);

/**
 * docs/map/capabilities.md mirrors the JSDoc of config/capabilities.ts, which names the owning tab's files. When a tab
 * goes but its capability group stays (other code reads it), those comments still name its files: the generated page
 * is checked for links, scripts and tokens, not for the paths and names it copies from code comments.
 */
export const mirrorsCodeComments = (file: string): boolean =>
  /(?:^|[\\/])docs[\\/]map[\\/]capabilities\.md$/.test(file);

/** The hand-off docs: the system map, the architecture by system, the task bank. */
export const HANDOFF_DOCS = ['docs/map', 'docs/architecture', 'docs/handoff'];

function markdownFiles(dir: string): string[] {
  return existsSync(dir)
    ? readdirSync(dir, { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.md'))
        .sort()
        .map((file) => path.join(dir, file))
    : [];
}

/** Top-level directories whose paths are checked. */
const PATH_ROOTS = ['src', 'brand', 'scripts', 'tools', 'config', 'docs', 'tests', 'packages', 'server'];
const PATH_RE = new RegExp(String.raw`(?<![\w@#./-])(?:${PATH_ROOTS.join('|')})/[^\s\`'",;)]*`, 'g');
const TOKEN_RE = /(?<![\w-])--[a-z][a-z0-9_-]*(?:<[^>\s]*>|\*)?/g;
const PNPM_BUILTINS = new Set(['install', 'add', 'remove', 'exec', 'dlx', 'update', 'why', 'list', 'audit', 'store']);
/** Capitalised words that are not code identifiers: CSS system colors, key names, built-in namespaces. */
export const NON_IDENTIFIERS: ReadonlySet<string> = new Set([
  'Canvas',
  'CanvasText',
  'Highlight',
  'HighlightText',
  'GrayText',
  'ButtonText',
  'ButtonFace',
  'ButtonBorder',
  'LinkText',
  'Enter',
  'Escape',
  'Tab',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Shift',
  'Space',
  'Intl',
  // HTTP methods (`PATCH /v1/…`; the four-letter ones pass as acronyms).
  'PATCH',
  'DELETE',
]);
/** CSS functions written as `name()` in prose: not code identifiers either. */
const CSS_FUNCTIONS: ReadonlySet<string> = new Set([
  ...['var', 'calc', 'min', 'max', 'clamp', 'env', 'url', 'attr'],
  ...['rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch', 'color'],
]);

export interface DocContext {
  /** Every generated token name, `--` included. */
  readonly tokens: ReadonlySet<string>;
  readonly scripts: ReadonlySet<string>;
  /** Identifiers exported anywhere in the scanned source trees. */
  readonly exports: ReadonlySet<string>;
  readonly eslintRules: ReadonlySet<string>;
  readonly stylelintRules: ReadonlySet<string>;
  /** Repo-relative path (forward slashes) exists. */
  readonly exists: (repoPath: string) => boolean;
  /** A public checkout: a path the private tree keeps to itself (NEVER_SHIP), so its absence is no mistake. */
  readonly leftOut?: (repoPath: string) => boolean;
  /** Features in config/features.ts: passages tagged for any other feature are not checked. */
  readonly features?: ReadonlySet<string>;
}

export interface DocFinding {
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

/** First segments of the token families (`color`, `space`, `layout`, …): a `--x` outside them is not a token. */
function tokenFamilies(tokens: ReadonlySet<string>): Set<string> {
  return new Set([...tokens].map((token) => token.slice(2).split('-')[0] ?? ''));
}

function checkToken(raw: string, ctx: DocContext, families: ReadonlySet<string>): string | null {
  const family = raw.slice(2).split(/[-<*]/)[0] ?? '';
  if (!families.has(family)) return null;
  // A bare family name (`--icon`, `--font`) is a CLI flag: tokens always have a segment after their family.
  if (raw === `--${family}` && !ctx.tokens.has(raw)) return null;
  const pattern = /<[^>]*>$|\*$/.exec(raw);
  if (pattern !== null) {
    const prefix = raw.slice(0, pattern.index);
    return [...ctx.tokens].some((token) => token.startsWith(prefix)) ? null : `no token matches ${raw}`;
  }
  return ctx.tokens.has(raw) ? null : `unknown token ${raw}`;
}

/** A build output folder (gitignored, e.g. `packages/cli/dist`): it exists only after its build. */
const BUILD_OUTPUT_SEGMENT = 'dist';

/**
 * The checkable part of a path: up to its first placeholder segment or build output folder (`…/dist/…`: checked up
 * to the folder that holds it), without an anchor or trailing punctuation.
 */
export function pathPrefix(raw: string): string {
  const clean = raw.replace(/#.*$/, '').replace(/[.:]+$/, '');
  const kept: string[] = [];
  for (const segment of clean.split('/')) {
    if (/[<>*{}[\]]/.test(segment) || segment === BUILD_OUTPUT_SEGMENT) break;
    kept.push(segment);
  }
  return kept.join('/').replace(/\/+$/, '');
}

function checkPath(raw: string, ctx: DocContext): string | null {
  const prefix = pathPrefix(raw);
  return prefix === '' || ctx.exists(prefix) || ctx.leftOut?.(prefix) === true ? null : `missing path ${raw}`;
}

function checkPnpm(span: string, ctx: DocContext): string | null {
  const words = span.trim().split(/\s+/);
  if (words[0] !== 'pnpm') return null;
  let script = words[1];
  if (script === 'run') script = words[2];
  if (script === undefined || script.startsWith('-') || PNPM_BUILTINS.has(script)) return null;
  return ctx.scripts.has(script) ? null : `unknown script "pnpm ${script}"`;
}

/** The identifier a span names, if it is one: `Button`, `<Tile size="sm">`, `useAnnounce()`, `SETTINGS_PARAM`. */
export function spanIdentifier(span: string): string | null {
  const trimmed = span.trim();
  const jsx = /^<\/?([A-Z][A-Za-z0-9]*)(?=[\s/>.]|$)/.exec(trimmed);
  if (jsx !== null) return jsx[1] ?? null;
  const pascal = /^([A-Z][A-Za-z0-9]*)(?=$|[\s(.<])/.exec(trimmed);
  if (pascal !== null) return pascal[1] ?? null;
  const call = /^([a-z][A-Za-z0-9]*)\(\)$/.exec(trimmed);
  if (call !== null) return call[1] ?? null;
  return null;
}

function checkIdentifier(span: string, ctx: DocContext): string | null {
  const name = spanIdentifier(span);
  if (name === null || NON_IDENTIFIERS.has(name) || CSS_FUNCTIONS.has(name)) return null;
  if (/^[A-Z][A-Z0-9]*$/.test(name) && name.length <= 4) return null; // acronyms: RTL, CSS, SVG, WCAG
  return ctx.exports.has(name) ? null : `"${name}" is not exported by any module`;
}

function checkTag(kind: string, value: string, ctx: DocContext): string[] {
  const problems: string[] = [];
  const names = value
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  if (kind === 'lint' || kind === 'stylelint') {
    const known = kind === 'lint' ? ctx.eslintRules : ctx.stylelintRules;
    for (const name of names) if (!known.has(name)) problems.push(`[${kind}: ${name}] names no configured rule`);
  } else if (kind === 'test') {
    for (const match of value.matchAll(PATH_RE)) {
      const problem = checkPath(match[0], ctx);
      if (problem !== null) problems.push(problem);
    }
  }
  return problems;
}

/** Every finding in one markdown file. `file` is the repo-relative path (for messages and relative links). */
export function checkMarkdown(file: string, text: string, ctx: DocContext): DocFinding[] {
  const findings: DocFinding[] = [];
  const families = tokenFamilies(ctx.tokens);
  let owners: (string | null)[];
  try {
    owners = lineFeatures(text, file);
  } catch (error) {
    return [{ file, line: 1, message: error instanceof Error ? error.message : String(error) }];
  }
  const shipped = (index: number): boolean => {
    const owner = owners[index] ?? null;
    return owner === null || ctx.features === undefined || ctx.features.has(owner);
  };
  let fence: string | null = null;
  for (const [index, line] of text.split('\n').entries()) {
    const fenceMark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fenceMark !== undefined) {
      if (fence === null) fence = fenceMark[0] ?? null;
      else if (fenceMark.startsWith(fence)) fence = null;
      continue;
    }
    if (fence !== null || line.includes(PLANNED_MARKER) || !shipped(index)) continue;
    const report = (message: string | null): void => {
      if (message !== null) findings.push({ file, line: index + 1, message });
    };
    // Generated-region markers and HTML comments carry no references.
    const prose = line.replace(/<!--.*?-->/g, '');
    for (const match of prose.matchAll(/`([^`]+)`/g)) {
      const span = match[1] ?? '';
      report(checkPnpm(span, ctx));
      const mirrored = mirrorsCodeComments(file);
      if (!identifiersExempt(file) && !mirrored) report(checkIdentifier(span, ctx));
      for (const token of span.matchAll(TOKEN_RE)) report(checkToken(token[0], ctx, families));
      if (!mirrored) for (const repoPath of span.matchAll(PATH_RE)) report(checkPath(repoPath[0], ctx));
    }
    const outsideCode = prose.replace(/`[^`]*`/g, '');
    for (const tag of outsideCode.matchAll(/\[(lint|stylelint|test):\s*([^\]]+)\]/g)) {
      for (const problem of checkTag(tag[1] ?? '', tag[2] ?? '', ctx)) report(problem);
    }
    for (const link of outsideCode.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = link[1] ?? '';
      if (/^(?:[a-z]+:|#)/i.test(target)) continue;
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), target.replace(/#.*$/, '')));
      if (!ctx.exists(resolved)) report(`broken link ${target}`);
    }
  }
  return findings;
}

// ── Component coverage ───────────────────────────────────────────────────────────────────────────

/** The value exports of the UI index, in order: `export { A, b as c } from …` lists (type-only entries skipped). */
export function uiValueExports(indexSource: string): string[] {
  const names: string[] = [];
  for (const match of indexSource.matchAll(/\bexport\s+\{([^}]*)\}/g)) {
    for (const entry of (match[1] ?? '').split(',')) {
      const trimmed = entry.trim();
      if (trimmed === '' || trimmed.startsWith('type ')) continue;
      const name = trimmed.split(/\s+as\s+/).pop();
      if (name !== undefined && name !== '') names.push(name);
    }
  }
  return names;
}

/** Every identifier a backticked span names in a markdown table row (`Button`, `<Tile size="sm">`, `weekOf()`). */
export function tableIdentifiers(markdown: string): Set<string> {
  const names = new Set<string>();
  for (const line of markdown.split('\n')) {
    if (!line.trimStart().startsWith('|')) continue;
    for (const match of line.matchAll(/`([^`]+)`/g)) {
      const span = (match[1] ?? '').trim();
      const name = spanIdentifier(span) ?? /^([A-Za-z_$][\w$]*)$/.exec(span)?.[1] ?? null;
      if (name !== null) names.add(name);
    }
  }
  return names;
}

/** One finding per UI export that no table row of the components chapter names. */
export function checkComponentCoverage(
  indexSource: string,
  chapter: string,
  indexPath: string = UI_INDEX,
): DocFinding[] {
  const named = tableIdentifiers(chapter);
  return uiValueExports(indexSource)
    .filter((name) => !named.has(name))
    .map((name) => ({
      file: COMPONENTS_CHAPTER,
      line: 1,
      message:
        `"${name}" is exported by ${indexPath} but no "Need X → use Y" table row names it. ` +
        'Add a row (Need | Use | Notes) in the right group, with the name in backticks.',
    }));
}

/** One finding per config/workbench.ts entry without a JSDoc summary or without an `@feature` that ships. */
export function checkWorkbenchModules(configText: string, features: ReadonlySet<string>): DocFinding[] {
  const lines = configText.split('\n');
  return workbenchEntries(configText).flatMap((entry) => {
    const at = { file: WORKBENCH_FILE, line: entry.to + 1 };
    const findings: DocFinding[] = [];
    if (moduleSummary(lines, entry) === '') {
      findings.push({ ...at, message: `workbench module '${entry.id}' has no JSDoc saying what it is` });
    }
    if (entry.feature === null) {
      findings.push({
        ...at,
        message: `workbench module '${entry.id}' names no owner (\`@feature <id>\` in its JSDoc)`,
      });
    } else if (!features.has(entry.feature)) {
      findings.push({
        ...at,
        message: `workbench module '${entry.id}': @feature ${entry.feature} is not in config/features.ts`,
      });
    }
    return findings;
  });
}

// ── Context from the repository ──────────────────────────────────────────────────────────────────

const EXPORT_DECLARATION =
  /\bexport\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:abstract\s+)?(?:function\*?|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g;
const EXPORT_LIST = /\bexport\s+(?:type\s+)?\{([^}]*)\}/g;

/** Identifiers a TS module exports (declarations and `export { a, b as c }` lists). */
export function exportedNames(source: string): string[] {
  const names: string[] = [];
  for (const match of source.matchAll(EXPORT_DECLARATION)) names.push(match[1] ?? '');
  for (const match of source.matchAll(EXPORT_LIST)) {
    for (const entry of (match[1] ?? '').split(',')) {
      const name = entry
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)
        .pop();
      if (name !== undefined && name !== '') names.push(name);
    }
  }
  return names.filter(Boolean);
}

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.(?:ts|tsx)$/.test(file) && !file.includes('node_modules'))
    .map((file) => path.join(dir, file));
}

function quotedNames(source: string): Set<string> {
  return new Set([...source.matchAll(/'([@\w/-]+)'/g)].map((match) => match[1] ?? ''));
}

function ruleFiles(dir: string, prefix: string): string[] {
  return readdirSync(dir)
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .map((file) => `${prefix}/${file.replace(/\.ts$/, '')}`);
}

export async function repoContext(root: string = REPO_ROOT): Promise<DocContext> {
  const { brand } = await loadBrand();
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
  const exports = new Set<string>();
  for (const dir of ['src', 'brand', 'tools', 'config', 'scripts', 'packages', 'server']) {
    for (const file of sourceFiles(path.join(root, dir))) {
      for (const name of exportedNames(readFileSync(file, 'utf8'))) exports.add(name);
    }
  }
  const eslintConfig = readFileSync(path.join(root, 'eslint.config.js'), 'utf8');
  const eslintRules = quotedNames(eslintConfig);
  for (const rule of ruleFiles(path.join(root, 'tools/eslint-plugin-local/rules'), 'local')) eslintRules.add(rule);
  // Restriction blocks become `restrict/<name>` rules (tools/eslint-plugin-local/restrictions.ts).
  for (const match of eslintConfig.matchAll(/name:\s*'([\w-]+)'/g)) eslintRules.add(`restrict/${match[1] ?? ''}`);
  const stylelintRules = quotedNames(readFileSync(path.join(root, 'stylelint.config.js'), 'utf8'));
  for (const rule of ruleFiles(path.join(root, 'tools/stylelint-plugin-local/rules'), 'local'))
    stylelintRules.add(rule);
  return {
    tokens: new Set(tokenNames(brand)),
    scripts: new Set(Object.keys(pkg.scripts ?? {})),
    exports,
    eslintRules,
    stylelintRules,
    exists: (repoPath) => existsSync(path.join(root, repoPath)),
    // The terms file is there in the private tree only, where every path must exist. A folder of screenshots stays home.
    ...(existsSync(path.join(root, TERMS_FILE))
      ? {}
      : { leftOut: (repoPath: string) => isNeverShip(repoPath) || isNeverShip(`${repoPath}/a.png`) }),
    features: new Set<string>(FEATURES),
  };
}

async function main(): Promise<void> {
  const ctx = await repoContext();
  const findings = checkedFiles().flatMap((file) => {
    const rel = path.relative(REPO_ROOT, file).split(path.sep).join('/');
    return checkMarkdown(rel, readFileSync(file, 'utf8'), ctx);
  });
  const chapter = path.join(REPO_ROOT, COMPONENTS_CHAPTER);
  if (existsSync(chapter)) {
    for (const index of UI_INDEXES) {
      findings.push(
        ...checkComponentCoverage(
          readFileSync(path.join(REPO_ROOT, index), 'utf8'),
          readFileSync(chapter, 'utf8'),
          index,
        ),
      );
    }
  }
  findings.push(
    ...checkWorkbenchModules(readFileSync(path.join(REPO_ROOT, WORKBENCH_FILE), 'utf8'), new Set<string>(FEATURES)),
  );
  // The hand-off coverage: cards, registries, capabilities, scripts, backend checklists, recipe endings, sizes.
  const coverage = await mapFindings(REPO_ROOT);
  for (const message of coverage) console.error(message);
  if (findings.length > 0 || coverage.length > 0) {
    for (const finding of findings) console.error(`${finding.file}:${String(finding.line)}: ${finding.message}`);
    console.error(
      `check-docs: ${String(findings.length + coverage.length)} problem(s). Fix the name, mark a not-yet-built thing with "${PLANNED_MARKER}" on the same line, or add the missing ${COMPONENTS_CHAPTER} row.`,
    );
    process.exit(1);
  }
  console.log(
    'check-docs: every reference in docs/design-bible, docs/recipes, docs/coding-standards.md, docs/coding-architecture.md, ' +
      `AGENTS.md, docs/map, docs/architecture and docs/handoff resolves, every ${UI_INDEXES.join(' and ')} export has a row in ` +
      `${COMPONENTS_CHAPTER}, every ${WORKBENCH_FILE} module says what it is and which feature owns it, and the ` +
      'hand-off coverage holds (feature cards, registries, capabilities, scripts, backend checklists, recipe endings, ' +
      'AGENTS.md and architecture sizes)',
  );
}

if (import.meta.main) await main();
