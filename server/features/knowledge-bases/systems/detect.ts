/**
 * Detecting a project's systems (design § 7.2), deterministically, from its tracked paths, a few small files it reads
 * (CLAUDE.md / AGENTS.md / README, package.json and plugin manifests) and its Areas. Pure: ./catalogue.ts records the
 * result without undoing anything a person decided.
 *
 *  1. Areas       every confirmed or suggested area is a system (an ignored one stays ignored)
 *  2. Modules     a folder under a module-holder (`modules/`, `features/`, `(apps)/`, `services/`, `plugins/`,
 *                 `packages/`, `crates/`, `apps/`, `cmd/`, `internal/`) holding ≥ MIN_SOURCE_FILES code files; a
 *                 top-level folder holding ≥ MIN_TOP_LEVEL_FILES code files
 *  3. Docs        every CLAUDE.md / AGENTS.md below the root names its folder (`<x>/src/CLAUDE.md` names `<x>`): its
 *                 heading gives the name, its first paragraph the description, a `(Name)` in the heading an alias;
 *                 the root doc's `**Products:**` list names the products and what each is
 *  4. Manifests   package.json `name` (scope dropped) and plugin manifest ids become aliases of their folder's system
 *  5. Shapes      a file-name shape repeated with ≥ MIN_SHAPE_REPEATS systems' names in one folder
 *                 (`sampleshop/api/conceptcor_routes.py`, …) becomes a name-pattern rule of each
 *  6. Join        candidates whose names normalize alike (`launch-site` ≡ `launchsite`) are ONE system with several
 *                 roots; a doc-stated pair (`Compositor Engine (CompCor)`) joins the folder into the named product
 *  7. Layers      a folder holding other systems (`apps/server`, `frontend`) is their layer and parent; a top-level
 *                 holder with several (`packages`, `plugins`) becomes a layer too
 */
import type {
  KnowledgeSystemKind,
  KnowledgeSystemStatus,
  SystemRole,
  SystemRuleKind,
  SystemSource,
} from '../../../../src/api/contract/knowledge-index.ts';
import { languageOf } from '../symbols/languages.ts';
import { joinKey, normalizeKey } from './rules.ts';

export interface DetectArea {
  readonly id: string;
  readonly path: string;
  readonly name: string;
  readonly kind: 'app' | 'package' | 'plugin' | 'service' | 'other';
  readonly status: KnowledgeSystemStatus;
}

export interface DetectInput {
  /** Every tracked file, root-relative POSIX. */
  readonly paths: readonly string[];
  /** A small file's text (docs, manifests), or null. Called only for the files detection needs. */
  readonly readFile: (path: string) => Promise<string | null>;
  readonly areas: readonly DetectArea[];
}

export interface SystemCandidate {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly kind: KnowledgeSystemKind;
  /** The key of the system this one sits inside, or null. */
  readonly parentKey: string | null;
  readonly areaId: string | null;
  readonly source: SystemSource;
  readonly status: KnowledgeSystemStatus;
  readonly aliases: readonly string[];
  readonly rules: readonly { readonly kind: SystemRuleKind; readonly pattern: string; readonly role: SystemRole }[];
}

export const MIN_SOURCE_FILES = 3;
export const MIN_TOP_LEVEL_FILES = 10;
export const MIN_SHAPE_REPEATS = 3;
/** A doc's description is its first paragraph, at most this long. */
const DESCRIPTION_CHARS = 300;

const HOLDERS: Readonly<Record<string, KnowledgeSystemKind>> = {
  modules: 'module',
  features: 'module',
  '(apps)': 'module',
  services: 'service',
  plugins: 'plugin',
  packages: 'package',
  crates: 'package',
  apps: 'app',
  cmd: 'app',
  internal: 'module',
};
/** Holders that hold systems only at the top of the tree (`plugins/x`, not `src/core/plugins/x`). */
const TOP_ONLY_HOLDERS = new Set(['plugins', 'packages', 'apps', 'cmd']);
/** Top-level holders that become a layer of their own when they hold several systems. */
const LAYER_HOLDERS = new Set(['packages', 'plugins', 'crates', 'libs']);
/** A doc in one of these folders describes the folder above it (`frontend/src/CLAUDE.md` is the frontend's). */
const DOC_DESCRIBES_PARENT = new Set(['src', 'source', 'lib']);
/** Top-level folders that are never systems by size alone. */
const NOT_A_SYSTEM = new Set([
  'docs',
  'doc',
  'test',
  'tests',
  'data',
  'research',
  'examples',
  'fixtures',
  'node_modules',
  'vendor',
  'third_party',
  'dist',
  'build',
  'out',
  'coverage',
]);
/** Folder names too generic to be a system's name on their own: nested, they are named under their parent. */
const GENERIC_FOLDERS = new Set([
  'native',
  'core',
  'api',
  'app',
  'web',
  'client',
  'server',
  'common',
  'engine',
  'ui',
  'src',
]);
const DOC_FILE = /(^|\/)(CLAUDE|AGENTS)\.md$/;
const PLUGIN_MANIFEST = /(^|\/)(plugin|manifest)\.json$/;

const SOURCE_PRIORITY: readonly SystemSource[] = [
  'area',
  'workspace',
  'module-dir',
  'doc',
  'manifest',
  'alias',
  'community',
  'person',
];

interface Raw {
  readonly root: string;
  readonly source: SystemSource;
  readonly kind: KnowledgeSystemKind;
  readonly areaId?: string;
  readonly status?: KnowledgeSystemStatus;
  name?: string;
  description?: string;
  /** Names this candidate also goes by (folder names, manifest names). */
  readonly aliases: string[];
  /** A doc says this folder IS that product (`Compositor Engine (CompCor)`): join into it. */
  joinInto?: string;
  /** The key a nested generic folder takes (`cutcor-native`). */
  keyOverride?: string;
}

const dirOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const baseOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** The heading, the name part before a dash or colon, any `(Name)` in it, and the first paragraph. */
export function readDoc(text: string): { name: string | null; parenthetical: string[]; description: string } {
  const lines = text.split('\n');
  const headingIndex = lines.findIndex((line) => /^#\s+\S/.test(line));
  const heading = headingIndex < 0 ? '' : (lines[headingIndex] ?? '').replace(/^#\s+/, '').trim();
  const parenthetical = [...heading.matchAll(/\(([^()]{2,40})\)/g)].map((match) => (match[1] ?? '').trim());
  const name =
    heading
      .replace(/\([^()]*\)/g, '')
      .split(/\s+[—–-]\s+|:\s/)[0]
      ?.trim() ?? '';
  const paragraph: string[] = [];
  for (const line of lines.slice(headingIndex + 1)) {
    if (line.trim() === '') {
      if (paragraph.length > 0) break;
      continue;
    }
    if (/^(#|```|\||>|<!--)/.test(line.trim())) {
      if (paragraph.length > 0) break;
      continue;
    }
    paragraph.push(line.trim());
  }
  const description = paragraph.join(' ').replace(/\*\*|`/g, '');
  return {
    name: name === '' ? null : name.slice(0, 200),
    parenthetical,
    description:
      description.length > DESCRIPTION_CHARS ? `${description.slice(0, DESCRIPTION_CHARS - 1)}…` : description,
  };
}

/** A root doc's product list (`**Products:** Sampleshop (shared infrastructure), CompCor (VFX compositor), …`). */
export function readProducts(text: string): { name: string; description: string }[] {
  const line = /^\s*\*\*Products?:?\*\*:?\s*(.+)$/im.exec(text)?.[1];
  if (line === undefined) return [];
  const out: { name: string; description: string }[] = [];
  for (const match of line.matchAll(/([A-Z][\w.+-]*(?:\s[A-Z][\w.+-]*)?)\s*\(([^)]*)\)/g)) {
    out.push({ name: (match[1] ?? '').trim(), description: (match[2] ?? '').trim() });
  }
  return out;
}

function moduleDirs(paths: readonly string[]): Raw[] {
  const counts = new Map<string, { kind: KnowledgeSystemKind; files: number }>();
  const topLevel = new Map<string, number>();
  for (const path of paths) {
    if (languageOf(path) === null) continue;
    const segments = path.split('/');
    if (segments.length >= 2) {
      const top = segments[0] ?? '';
      if (!(top in HOLDERS)) topLevel.set(top, (topLevel.get(top) ?? 0) + 1);
    }
    for (let i = 0; i + 2 < segments.length; i += 1) {
      const kind = HOLDERS[segments[i] ?? ''];
      if (kind === undefined || (i > 0 && TOP_ONLY_HOLDERS.has(segments[i] ?? ''))) continue;
      // A private or grouping folder (`_components`, `(shell)`, `.github`) is never a system of its own.
      if (/^[_.(]/.test(segments[i + 1] ?? '')) continue;
      const dir = segments.slice(0, i + 2).join('/');
      const entry = counts.get(dir) ?? { kind, files: 0 };
      entry.files += 1;
      counts.set(dir, entry);
    }
  }
  const out: Raw[] = [];
  for (const [dir, entry] of counts) {
    if (entry.files < MIN_SOURCE_FILES) continue;
    out.push({ root: dir, source: 'module-dir', kind: entry.kind, aliases: [baseOf(dir)] });
  }
  for (const [top, files] of topLevel) {
    if (files < MIN_TOP_LEVEL_FILES || top.startsWith('.') || NOT_A_SYSTEM.has(top.toLowerCase())) continue;
    out.push({ root: top, source: 'module-dir', kind: 'module', aliases: [top] });
  }
  return out;
}

/** Repeated file-name shapes holding systems' names: `{ dir/{name}_routes.py: [conceptcor, storycor, …] }`. */
function fileShapes(paths: readonly string[], keys: ReadonlySet<string>): Map<string, string[]> {
  const shapes = new Map<string, string[]>();
  for (const path of paths) {
    const base = baseOf(path);
    const tokens = base.split(/([_.-])/);
    for (let i = 0; i < tokens.length; i += 2) {
      const token = tokens[i] ?? '';
      const key = joinKey(token);
      if (token === '' || !keys.has(key)) continue;
      const template = [...tokens.slice(0, i), '{name}', ...tokens.slice(i + 1)].join('');
      const glob = `${dirOf(path) === '' ? '' : `${dirOf(path)}/`}${template}`;
      const list = shapes.get(glob) ?? [];
      list.push(key);
      shapes.set(glob, list);
      break;
    }
  }
  const filesIn = new Map<string, number>();
  for (const path of paths) filesIn.set(dirOf(path), (filesIn.get(dirOf(path)) ?? 0) + 1);
  for (const [glob, list] of shapes) {
    const distinct = new Set(list).size;
    // A bare `{name}.<ext>` shape counts only when it is what the folder is made of (`locales/en/cutcor.json`, …);
    // a few files that happen to share a system's name (`src/auth.rs`) are not a shape.
    const bare = /\/\{name\}\.[^./]+$/.test(`/${glob}`);
    const share = list.length / (filesIn.get(dirOf(glob)) ?? list.length);
    if (distinct < MIN_SHAPE_REPEATS || (bare && share < 0.5)) shapes.delete(glob);
  }
  return shapes;
}

interface Group {
  readonly join: string;
  readonly members: Raw[];
  readonly patterns: Set<string>;
  productName?: string;
  productDescription?: string;
}

function pickKey(group: Group): string {
  const override = group.members.find((member) => member.keyOverride !== undefined)?.keyOverride;
  if (override !== undefined) return override;
  const forms = new Set(group.members.map((member) => normalizeKey(baseOf(member.root))));
  if (group.productName !== undefined) forms.add(normalizeKey(group.productName));
  // One spelling everywhere keeps it; spellings that differ only by separators keep the joined one (`launchsite`).
  const stripped = new Set([...forms].map((form) => form.replace(/-/g, '')));
  const only = forms.size === 1 ? [...forms][0] : stripped.size === 1 ? [...stripped][0] : undefined;
  const key = only !== undefined && only !== '' ? only : group.join;
  const plugin = group.members.every((member) => member.kind === 'plugin');
  return plugin ? `plugin:${key}` : key;
}

const bySource = (a: Raw, b: Raw): number =>
  SOURCE_PRIORITY.indexOf(a.source) - SOURCE_PRIORITY.indexOf(b.source) || a.root.length - b.root.length;

/** The systems a project's files, docs, manifests and areas suggest (sorted by key). */
export async function detectSystems(input: DetectInput): Promise<SystemCandidate[]> {
  const raws: Raw[] = [];
  for (const area of input.areas) {
    raws.push({
      root: area.path,
      source: 'area',
      kind: area.kind === 'other' ? 'module' : area.kind,
      areaId: area.id,
      status: area.status,
      name: area.name,
      aliases: [baseOf(area.path), area.name],
    });
  }
  raws.push(...moduleDirs(input.paths));

  // The root doc's product list, and the docs below the root.
  const products = new Map<string, { name: string; description: string }>();
  for (const rootDoc of ['CLAUDE.md', 'AGENTS.md', 'README.md']) {
    if (!input.paths.includes(rootDoc)) continue;
    for (const product of readProducts((await input.readFile(rootDoc)) ?? ''))
      products.set(joinKey(product.name), product);
  }
  const topDirs = new Set(input.paths.filter((path) => path.includes('/')).map((path) => path.split('/')[0] ?? ''));
  for (const [join, product] of products) {
    const dir = [...topDirs].find((top) => joinKey(top) === join);
    if (dir !== undefined) raws.push({ root: dir, source: 'doc', kind: 'module', aliases: [dir], name: product.name });
  }
  for (const docPath of input.paths.filter((path) => DOC_FILE.test(path) && path.includes('/'))) {
    let folder = dirOf(docPath);
    if (DOC_DESCRIBES_PARENT.has(baseOf(folder)) && folder.includes('/')) folder = dirOf(folder);
    const doc = readDoc((await input.readFile(docPath)) ?? '');
    const folderJoin = joinKey(baseOf(folder));
    // `(CompCor)` joins the folder into a product the root doc lists, never into a layer it merely names
    // (`Data module (server)`).
    const named = doc.parenthetical.map(joinKey).find((join) => join !== folderJoin && products.has(join));
    raws.push({
      root: folder,
      source: 'doc',
      kind: 'module',
      aliases: [baseOf(folder)],
      ...(doc.name === null ? {} : { name: doc.name }),
      ...(doc.description === '' ? {} : { description: doc.description }),
      ...(named === undefined ? {} : { joinInto: named }),
    });
  }

  // Group by normalized name; a doc-stated pair joins its folder into the product it names.
  const groups = new Map<string, Group>();
  const nested = (root: string) => root.split('/').length;
  // A folder a doc says is a product (`compositor/` is CompCor) joins it under every source that found the folder.
  const joinOfRoot = new Map<string, string>();
  for (const raw of raws) if (raw.joinInto !== undefined) joinOfRoot.set(raw.root, raw.joinInto);
  for (const raw of raws.sort((a, b) => nested(a.root) - nested(b.root))) {
    let join = joinOfRoot.get(raw.root) ?? joinKey(baseOf(raw.root));
    // A nested doc folder with a generic name (`cutcor/native`) is its own system, named under its parent.
    const parentDir = dirOf(raw.root);
    if (
      raw.source === 'doc' &&
      !joinOfRoot.has(raw.root) &&
      parentDir !== '' &&
      GENERIC_FOLDERS.has(joinKey(baseOf(raw.root)))
    ) {
      const parentJoin = [...groups.values()].find((group) =>
        group.members.some((member) => member.root === parentDir),
      )?.join;
      if (parentJoin !== undefined) {
        join = `${parentJoin}${joinKey(baseOf(raw.root))}`;
        raw.keyOverride = `${parentJoin}-${normalizeKey(baseOf(raw.root))}`;
      }
    }
    if (join === '') continue;
    const group = groups.get(join) ?? { join, members: [], patterns: new Set<string>() };
    if (!group.members.some((member) => member.root === raw.root && member.source === raw.source))
      group.members.push(raw);
    groups.set(join, group);
  }
  for (const [join, product] of products) {
    const group = groups.get(join);
    if (group === undefined) continue;
    group.productName = product.name;
    group.productDescription = product.description;
  }

  // Manifests: their names become aliases of the system whose root holds them.
  const rootOwner = new Map<string, Group>();
  for (const group of groups.values()) for (const member of group.members) rootOwner.set(member.root, group);
  for (const manifest of input.paths.filter((path) => baseOf(path) === 'package.json' || PLUGIN_MANIFEST.test(path))) {
    const group = rootOwner.get(dirOf(manifest));
    if (group === undefined) continue;
    const text = (await input.readFile(manifest)) ?? '';
    const value = /"(?:name|id)"\s*:\s*"([^"]{1,120})"/.exec(text)?.[1];
    if (value !== undefined) group.members[0]?.aliases.push(value.replace(/^@[^/]+\//, ''));
  }

  // Repeated file-name shapes become name-pattern rules of each system they name.
  for (const [glob, joins] of fileShapes(input.paths, new Set(groups.keys()))) {
    for (const join of new Set(joins)) groups.get(join)?.patterns.add(glob);
  }

  // Holder layers (`packages`, `plugins`) when they hold several systems.
  for (const holder of LAYER_HOLDERS) {
    const children = [...groups.values()].filter((group) =>
      group.members.some((member) => dirOf(member.root) === holder),
    );
    if (children.length >= 2 && !groups.has(holder))
      groups.set(holder, {
        join: holder,
        members: [{ root: holder, source: 'module-dir', kind: 'layer', aliases: [holder] }],
        patterns: new Set(),
      });
  }

  const candidates = [...groups.values()].map((group) => {
    const members = [...group.members].sort(bySource);
    const first = members[0];
    const key = pickKey(group);
    const area = members.find((member) => member.areaId !== undefined);
    const status: KnowledgeSystemStatus = members.some((member) => member.status === 'confirmed')
      ? 'confirmed'
      : members.some((member) => member.status === 'ignored') &&
          members.every((member) => member.source === 'area' || member.status === 'ignored')
        ? 'ignored'
        : 'suggested';
    const docMember = members.find((member) => member.source === 'doc' && member.name !== undefined);
    const name = group.productName ?? docMember?.name ?? area?.name ?? first?.name ?? baseOf(first?.root ?? key);
    const description =
      members.find((member) => member.description !== undefined)?.description ?? group.productDescription ?? '';
    const roots = [...new Set(members.map((member) => member.root))].sort();
    const aliases = [...new Set(members.flatMap((member) => member.aliases).map(normalizeKey))].filter(
      (alias) => alias !== '' && alias !== key && alias !== key.replace(/^plugin:/, ''),
    );
    const joined =
      new Set(members.map((member) => joinKey(baseOf(member.root)))).size > 1 ||
      members.some((member) => member.joinInto !== undefined);
    return {
      key,
      name,
      description,
      kind: first?.kind ?? 'module',
      roots,
      areaId: area?.areaId ?? null,
      source: joined && first?.source === 'doc' ? ('alias' as const) : (first?.source ?? 'module-dir'),
      status,
      aliases: aliases.sort(),
      patterns: [...group.patterns].sort(),
    };
  });

  // Layers and parents: a system whose primary root holds another's is its parent; one holding ≥ 2 is a layer.
  const primary = (roots: readonly string[]): string =>
    [...roots].sort((a, b) => nested(a) - nested(b) || a.localeCompare(b))[0] ?? '';
  const withPrimary = candidates.map((candidate) => ({ candidate, root: primary(candidate.roots) }));
  const out: SystemCandidate[] = withPrimary.map(({ candidate, root }) => {
    const containers = withPrimary
      .filter((other) => other.candidate.key !== candidate.key && root.startsWith(`${other.root}/`))
      .sort((a, b) => nested(b.root) - nested(a.root));
    const children = withPrimary.filter(
      (other) => other.candidate.key !== candidate.key && other.candidate.roots.some((r) => r.startsWith(`${root}/`)),
    ).length;
    const kind: KnowledgeSystemKind =
      children >= 2 && (candidate.kind === 'app' || candidate.kind === 'module' || candidate.kind === 'layer')
        ? 'layer'
        : candidate.kind;
    return {
      key: candidate.key,
      name: candidate.name,
      description: candidate.description,
      kind,
      parentKey: containers[0]?.candidate.key ?? null,
      areaId: candidate.areaId,
      source: candidate.source,
      status: candidate.status,
      aliases: candidate.aliases,
      rules: [
        ...candidate.roots.map((rootPath) => ({
          kind: 'path-glob' as const,
          pattern: `${rootPath}/**`,
          role: 'home' as const,
        })),
        // A shape in a shared folder (`sampleshop/api/{name}_routes.py`) touches the system; the folder keeps the home.
        ...candidate.patterns.map((pattern) => ({ kind: 'name-pattern' as const, pattern, role: 'touches' as const })),
      ],
    };
  });
  return out.sort((a, b) => a.key.localeCompare(b.key));
}
