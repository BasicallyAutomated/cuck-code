/**
 * The system map's model, read from the code: the feature manifests (FEATURE_REGISTRY), the contract (FEATURE_APIS),
 * both backends' fragment tables, config/capabilities.ts, the copy, the tests and the docs, plus the declared lists
 * in this folder (registries, glossary, scripts, backend checklists). Nothing here is hand-maintained except those
 * lists; render.ts turns the model into docs/map/.
 */
import { capabilityGroups } from '../gen/remove-feature.ts';
import { camelCase, pascalCase } from '../gen/lib/names.ts';
import type { BackendCoverage } from './backend.ts';
import type { GlossaryTerm } from './glossary.ts';
import type { RegistryEntry } from './registries.ts';
import { Repo } from './repo.ts';
import type { ScriptDoc } from './script-docs.ts';

// ── The model ─────────────────────────────────────────────────────────────────────────────────────

export interface Endpoint {
  readonly id: string;
  readonly method: string;
  readonly path: string;
  readonly kind: string;
}

export interface ApiModel {
  /** The export name (`chatApi`). */
  readonly name: string;
  /** The contract file. */
  readonly file: string;
  /** The feature that owns it, or null for a core API. */
  readonly owner: string | null;
  readonly endpoints: readonly Endpoint[];
  readonly clientMethods: readonly string[];
  /** How the mock backend loads it. */
  readonly loading: 'core' | 'lazy';
  readonly wakesOn: readonly string[];
  readonly mockFile: string | null;
  readonly httpFile: string | null;
  /** State keys the mock fragment lends (`provides`). */
  readonly provides: readonly string[];
  readonly backend: BackendCoverage | null;
}

export interface CapabilitySwitch {
  readonly group: string;
  readonly key: string;
  /** The default, as code (`true`, `'none'`). */
  readonly value: string;
  readonly doc: string;
  /** Test files that set it to something other than its default (`withSwitches`). */
  readonly offTests: readonly string[];
}

export interface CapabilityGroupModel {
  readonly key: string;
  /** The feature that owns it (removed with it), or null. */
  readonly owner: string | null;
  readonly doc: string;
  readonly switches: readonly CapabilitySwitch[];
}

export type EdgeKind = 'link' | 'nav' | 'api' | 'capability' | 'mock' | 'wakes';

export interface Edge {
  /** A feature id, or `core` (src/app, src/api and the core mocks). */
  readonly from: string;
  readonly to: string;
  readonly kind: EdgeKind;
  /** What the code does, as code (`featureShips('calendar')`, `api.createFile()`). */
  readonly via: string;
  /** Where (repo-relative files, sorted). */
  readonly files: readonly string[];
}

export interface Item {
  readonly id: string;
  readonly title: string;
  readonly detail?: string;
}

export interface FileLayer {
  readonly layer: string;
  readonly paths: readonly string[];
}

export interface FeatureModel {
  readonly id: string;
  readonly title: string;
  readonly ships: boolean;
  readonly routes: readonly { readonly id: string; readonly path: string; readonly devOnly: boolean }[];
  readonly nav: {
    readonly icon: string;
    readonly priority: number;
    readonly end: boolean;
    readonly badge: boolean;
  } | null;
  readonly files: readonly FileLayer[];
  readonly apis: readonly ApiModel[];
  readonly capabilities: readonly CapabilityGroupModel[];
  readonly settingsSections: readonly Item[];
  readonly commands: readonly Item[];
  readonly notificationKinds: readonly Item[];
  readonly searchSources: readonly Item[];
  readonly links: readonly Item[];
  readonly overlays: readonly Item[];
  readonly tours: readonly Item[];
  readonly help: readonly string[];
  readonly prefetch: boolean;
  /** Registries this feature owns (`feature` in registries.ts). */
  readonly exposes: readonly string[];
  /** Registries it adds entries to or reads from. */
  readonly consumes: readonly string[];
  readonly recipes: readonly string[];
  readonly tests: readonly string[];
  /** Pluggable sections (permission atoms, AI tools, approvals, resources): see SECTION_PROVIDERS. */
  readonly sections: readonly {
    readonly id: string;
    readonly title: string;
    readonly empty: string;
    readonly items: readonly Item[];
  }[];
}

export interface PackageModel {
  readonly dir: string;
  readonly name: string;
  /** brand-sync writes `name` from the brand: the map names the package by its folder instead. */
  readonly brandName: boolean;
  readonly description: string;
  readonly scripts: readonly string[];
  readonly dependsOn: readonly string[];
}

export interface MapModel {
  readonly features: readonly FeatureModel[];
  readonly apis: readonly ApiModel[];
  readonly capabilities: readonly CapabilityGroupModel[];
  readonly edges: readonly Edge[];
  readonly registries: readonly RegistryEntry[];
  readonly registryGroups: Readonly<Record<string, string>>;
  readonly glossary: readonly GlossaryTerm[];
  readonly scripts: readonly { readonly key: string; readonly command: string; readonly doc: ScriptDoc | null }[];
  readonly scriptDocs: Readonly<Record<string, ScriptDoc>>;
  readonly scriptGroups: Readonly<Record<string, string>>;
  readonly packages: readonly PackageModel[];
  readonly generalChecklists: readonly string[];
  readonly backend: Readonly<Record<string, BackendCoverage>>;
  readonly shipped: ReadonlySet<string>;
}

// ── Loose shapes of what the modules export (the tree may be a copy: imported at run time) ────────

interface ManifestShape {
  readonly id: string;
  readonly routes: readonly {
    readonly id: string;
    readonly titleKey: string;
    readonly optionalParam?: string;
    readonly devOnly?: boolean;
  }[];
  readonly nav?: {
    readonly icon: string;
    readonly titleKey: string;
    readonly navPriority: number;
    readonly end?: boolean;
    readonly badge?: unknown;
  };
  readonly settingsSections?: readonly { readonly id: string; readonly titleKey: string; readonly order: number }[];
  readonly commands?: readonly {
    readonly id: string;
    readonly titleKey: string;
    readonly action: { readonly to: string };
  }[];
  readonly notificationKinds?: readonly { readonly id: string; readonly titleKey: string; readonly subject: string }[];
  readonly search?: readonly { readonly id: string; readonly titleKey: string }[];
  readonly overlays?: readonly { readonly id: string }[];
  readonly tours?: readonly { readonly id: string; readonly route: string; readonly steps: readonly unknown[] }[];
  readonly help?: readonly string[];
  readonly links?: readonly { readonly kind: string; readonly params: readonly string[] }[];
  readonly prefetch?: unknown;
}

interface ApiShape {
  readonly endpoints: Readonly<
    Record<string, { readonly method: string; readonly path: string; readonly kind: string }>
  >;
  readonly client?: (transport: unknown) => Record<string, unknown>;
}

const STUB_TRANSPORT = { request: () => Promise.resolve(), stream: () => ({}) };

// ── Helpers ───────────────────────────────────────────────────────────────────────────────────────

/** A copy key's English text (`mail.settings.accounts.title`), or the key when it is not a plain string. */
function copyText(catalog: unknown, key: string): string {
  let node: unknown = catalog;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return key;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : key;
}

const uniqueSorted = (values: Iterable<string>): string[] => [...new Set(values)].sort();

/** The first JSDoc block's text right above line `index` (stars and indentation stripped), or ''. */
function docAbove(lines: readonly string[], index: number): string {
  let end = index - 1;
  while (end >= 0 && (lines[end] ?? '').trim() === '') end -= 1;
  if (!(lines[end] ?? '').trim().endsWith('*/')) return '';
  let start = end;
  while (start >= 0 && !(lines[start] ?? '').trim().startsWith('/**')) start -= 1;
  return lines
    .slice(start, end + 1)
    .map((line) =>
      line
        .trim()
        .replace(/^\/\*\*\s?/, '')
        .replace(/\s?\*\/$/, '')
        .replace(/^\*\s?/, ''),
    )
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ── Capabilities ──────────────────────────────────────────────────────────────────────────────────

/** The switches a test file sets away from their defaults (`withSwitches(…, { group: { key: value } })`). */
export function offSwitches(
  source: string,
  defaults: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
): string[] {
  const found: string[] = [];
  // `withSwitches(importOriginal, { … })`, or a hand-written mock of config/capabilities.ts (`chat: { ...actual, k: v }`).
  const calls: string[] = [];
  for (let from = source.indexOf('withSwitches('); from >= 0; from = source.indexOf('withSwitches(', from + 1)) {
    calls.push(source.slice(from, from + 1200));
  }
  if (source.includes("config/capabilities.ts'") && !source.includes('withSwitches(')) calls.push(source);
  for (const call of calls) {
    for (const group of call.matchAll(/\b(\w+):\s*\{([^{}]*)\}/g)) {
      const groupKey = group[1] ?? '';
      const groupDefaults = defaults[groupKey];
      if (groupDefaults === undefined) continue;
      for (const entry of (group[2] ?? '').matchAll(/\b(\w+):\s*(true|false|'[^']*'|\d+)/g)) {
        const key = entry[1] ?? '';
        if (!(key in groupDefaults)) continue;
        const value = entry[2] ?? '';
        if (value !== JSON.stringify(groupDefaults[key]).replace(/"/g, "'")) found.push(`${groupKey}.${key}`);
      }
    }
  }
  return uniqueSorted(found);
}

function collectCapabilities(
  repo: Repo,
  defaults: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
  featureIds: ReadonlySet<string>,
): CapabilityGroupModel[] {
  const text = repo.read('config/capabilities.ts');
  const lines = text.split('\n');
  const testFiles = [...repo.files('tests'), ...repo.files('src')].filter(
    (file) => /\.test\.tsx?$/.test(file) && /withSwitches\(|config\/capabilities\.ts'/.test(repo.read(file)),
  );
  const offBy = new Map<string, string[]>();
  for (const file of testFiles) {
    for (const flag of offSwitches(repo.read(file), defaults)) offBy.set(flag, [...(offBy.get(flag) ?? []), file]);
  }
  const groups = capabilityGroups(text);
  const byCamel = new Map([...featureIds].map((id) => [camelCase(id), id]));
  return groups.map((group) => {
    const keyLine = lines.findIndex((line, index) => index >= group.from && line.startsWith(`  ${group.key}: `));
    const groupDocLines = lines.slice(group.from, keyLine);
    const switches: CapabilitySwitch[] = [];
    // One switch per line (`    key: value as Type,`), or all on the group's line (`  files: { a: true as boolean },`).
    const candidates: { key: string; index: number }[] = [];
    for (let index = keyLine; index <= group.to; index += 1) {
      const line = lines[index] ?? '';
      if (index === keyLine) {
        const inline = /\{(.*)\},?$/.exec(line)?.[1];
        if (inline !== undefined)
          for (const match of inline.matchAll(/(\w+):/g)) candidates.push({ key: match[1] ?? '', index });
        continue;
      }
      const key = /^ {4}(\w+): /.exec(line)?.[1];
      if (key !== undefined) candidates.push({ key, index });
    }
    for (const { key, index } of candidates) {
      const value = defaults[group.key]?.[key];
      if (value === undefined || (typeof value === 'object' && value !== null)) continue;
      switches.push({
        group: group.key,
        key,
        value: typeof value === 'string' ? `'${value}'` : JSON.stringify(value),
        doc: (index === keyLine ? '' : docAbove(lines, index)) || bulletDoc(groupDocLines, key),
        offTests: offBy.get(`${group.key}.${key}`) ?? [],
      });
    }
    const owner = group.feature ?? byCamel.get(group.key) ?? null;
    const doc = docAbove(lines, keyLine);
    // A group with one switch is documented by the group's own JSDoc.
    const only = switches.length === 1 ? switches[0] : undefined;
    if (only?.doc === '') switches[0] = { ...only, doc };
    return { key: group.key, owner, doc, switches };
  });
}

/** A switch's bullet in its group's JSDoc (` *  - \`key\` …: text`, with its continuation lines), or ''. */
export function bulletDoc(docLines: readonly string[], key: string): string {
  // The bullet names the switch before its colon: `- \`key\`:`, `- \`a\`, \`key\`:`, `- \`key\` (needs …):`.
  const start = docLines.findIndex((line) => new RegExp(`^\\s*\\*\\s+-\\s+[^:]*\`${key}\``).test(line));
  if (start < 0) return '';
  const indent = /^\s*\*(\s+)-/.exec(docLines[start] ?? '')?.[1]?.length ?? 1;
  const parts = [(docLines[start] ?? '').replace(/^\s*\*\s+-\s+/, '')];
  for (const line of docLines.slice(start + 1)) {
    const body = /^\s*\*(\s*)(.*)$/.exec(line);
    if (body === null || (body[2] ?? '').startsWith('/') || (body[2] ?? '') === '') break;
    // A continuation is indented past the bullet's dash; anything else ends the bullet.
    if ((body[1] ?? '').length <= indent) break;
    parts.push(body[2] ?? '');
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

// ── APIs ──────────────────────────────────────────────────────────────────────────────────────────

/** Entries of a fragment table file: `boot(xApi, …)` / `onDemand(xApi, … import('./x.ts') …, { wakesOn })`. */
function fragmentEntries(
  text: string,
): Map<string, { loading: 'core' | 'lazy'; file: string | null; wakesOn: string[] }> {
  const constants = new Map<string, string[]>();
  for (const match of text.matchAll(/const (\w+)[^=]*= \[([^\]]*)\]/g)) {
    constants.set(
      match[1] ?? '',
      [...(match[2] ?? '').matchAll(/'([^']+)'/g)].map((value) => value[1] ?? ''),
    );
  }
  const entries = new Map<string, { loading: 'core' | 'lazy'; file: string | null; wakesOn: string[] }>();
  for (const line of text.split('\n')) {
    const entry = /^\s*(boot|onDemand|core|lazy)\((\w+),/.exec(line);
    if (entry === null) continue;
    const file = /import\('\.\/([\w.-]+)'\)/.exec(line)?.[1] ?? null;
    const wakes = /wakesOn: (?:\[([^\]]*)\]|(\w+))/.exec(line);
    const wakesOn =
      wakes === null
        ? []
        : wakes[1] !== undefined
          ? [...wakes[1].matchAll(/'([^']+)'/g)].map((value) => value[1] ?? '')
          : (constants.get(wakes[2] ?? '') ?? []);
    entries.set(entry[2] ?? '', {
      loading: entry[1] === 'boot' || entry[1] === 'core' ? 'core' : 'lazy',
      file,
      wakesOn,
    });
  }
  return entries;
}

/** The keys a mock fragment lends: `provides: (mock) => ({ key: …, … })`. */
function providedKeys(text: string): string[] {
  const at = text.indexOf('provides:');
  if (at < 0) return [];
  const open = text.indexOf('({', at);
  if (open < 0) return [];
  // Walk the object literal: a key starts right after its `{` or a `,` at the literal's own depth.
  let depth = 0;
  const keys: string[] = [];
  for (let index = open + 1; index < text.length; index += 1) {
    const char = text[index] ?? '';
    if ('{(['.includes(char)) depth += 1;
    else if ('})]'.includes(char)) depth -= 1;
    if (depth === 0) break;
    if (depth === 1 && (char === '{' || char === ',')) {
      const key = /^\s*(\w+)\s*:/.exec(text.slice(index + 1, index + 80))?.[1];
      if (key !== undefined) keys.push(key);
    }
  }
  return uniqueSorted(keys);
}

async function collectApis(
  repo: Repo,
  featureIds: ReadonlySet<string>,
  backend: Readonly<Record<string, BackendCoverage>>,
): Promise<ApiModel[]> {
  const { FEATURE_APIS } = (await repo.import('src/api/contract/endpoints.ts')) as {
    FEATURE_APIS: readonly ApiShape[];
  };
  const known = new Set<unknown>(FEATURE_APIS);
  const mockEntries = fragmentEntries(repo.read('src/api/worker/mock/fragments.ts'));
  const httpEntries = fragmentEntries(repo.read('src/api/worker/http/routes.ts'));
  const apis: ApiModel[] = [];
  const contractFiles = repo
    .files('src/api/contract')
    .filter((file) => /^src\/api\/contract\/[\w-]+\.ts$/.test(file) && !file.endsWith('.test.ts'));
  for (const file of contractFiles) {
    if (!/=\s*defineApi\(/.test(repo.read(file))) continue;
    const module = await repo.import(file);
    for (const [name, value] of Object.entries(module)) {
      if (!known.has(value)) continue;
      const api = value as ApiShape;
      const base = file.slice('src/api/contract/'.length, -'.ts'.length);
      const mock = mockEntries.get(name);
      const http = httpEntries.get(name);
      const mockFile = mock?.file == null ? null : `src/api/worker/mock/${mock.file}`;
      apis.push({
        name,
        file,
        owner: featureIds.has(base) ? base : null,
        endpoints: Object.entries(api.endpoints).map(([id, def]) => ({
          id,
          method: def.method,
          path: def.path,
          kind: def.kind,
        })),
        clientMethods: Object.keys(api.client?.(STUB_TRANSPORT) ?? {}).sort(),
        loading: mock?.loading ?? 'lazy',
        wakesOn: mock?.wakesOn ?? [],
        mockFile: mockFile ?? (repo.exists(`src/api/worker/mock/${base}.ts`) ? `src/api/worker/mock/${base}.ts` : null),
        httpFile:
          http?.file == null
            ? repo.exists(`src/api/worker/http/${base}.ts`)
              ? `src/api/worker/http/${base}.ts`
              : null
            : `src/api/worker/http/${http.file}`,
        provides: mockFile !== null && repo.exists(mockFile) ? providedKeys(repo.read(mockFile)) : [],
        backend: backend[name] ?? null,
      });
    }
  }
  return apis.sort((a, b) => a.name.localeCompare(b.name));
}

// ── Interactions ──────────────────────────────────────────────────────────────────────────────────

interface Unit {
  readonly id: string;
  readonly files: readonly string[];
}

function addEdge(
  edges: Map<string, { from: string; to: string; kind: EdgeKind; via: string; files: Set<string> }>,
  from: string,
  to: string,
  kind: EdgeKind,
  via: string,
  file: string,
): void {
  if (from === to) return;
  const key = `${from}|${to}|${kind}|${via}`;
  const edge = edges.get(key) ?? { from, to, kind, via, files: new Set<string>() };
  edge.files.add(file);
  edges.set(key, edge);
}

function collectEdges(
  repo: Repo,
  units: readonly Unit[],
  manifests: readonly ManifestShape[],
  apis: readonly ApiModel[],
  capabilities: readonly CapabilityGroupModel[],
  routeOwner: ReadonlyMap<string, string>,
): Edge[] {
  const edges = new Map<string, { from: string; to: string; kind: EdgeKind; via: string; files: Set<string> }>();
  const linkOwner = new Map(
    manifests.flatMap((manifest) => (manifest.links ?? []).map((link) => [link.kind, manifest.id] as const)),
  );
  const methodOwner = new Map<string, string>();
  for (const api of apis)
    if (api.owner !== null) for (const method of api.clientMethods) methodOwner.set(method, api.owner);
  const groupOwner = new Map(
    capabilities.filter((group) => group.owner !== null).map((group) => [group.key, group.owner ?? '']),
  );
  const apiOwner = new Map(apis.map((api) => [api.name, api.owner]));
  const lent = new Map<string, string>();
  for (const api of apis) if (api.owner !== null) for (const key of api.provides) lent.set(key, api.owner);

  for (const unit of units) {
    for (const file of unit.files) {
      const text = repo.read(file);
      for (const match of text.matchAll(/\b(featureShips|featurePath|featureItemPath)\('([\w-]+)'/g)) {
        const to = routeOwner.get(match[2] ?? '');
        if (to !== undefined) addEdge(edges, unit.id, to, 'link', `${match[1] ?? ''}('${match[2] ?? ''}')`, file);
      }
      for (const match of text.matchAll(/\bfeatureLinkPath\('([\w-]+)'/g)) {
        const to = linkOwner.get(match[1] ?? '');
        if (to !== undefined) addEdge(edges, unit.id, to, 'link', `featureLinkPath('${match[1] ?? ''}')`, file);
      }
      for (const match of text.matchAll(/\bpaths\.(route|item)\('([\w-]+)'/g)) {
        const to = routeOwner.get(match[2] ?? '');
        if (to !== undefined) addEdge(edges, unit.id, to, 'nav', `paths.${match[1] ?? ''}('${match[2] ?? ''}')`, file);
      }
      if (/\bpaths\.conversation\(/.test(text) && routeOwner.has('chat'))
        addEdge(edges, unit.id, 'chat', 'nav', 'paths.conversation()', file);
      for (const match of text.matchAll(/\bapi\.(\w+)\(/g)) {
        const to = methodOwner.get(match[1] ?? '');
        if (to !== undefined) addEdge(edges, unit.id, to, 'api', `api.${match[1] ?? ''}()`, file);
      }
      for (const match of text.matchAll(/\bCAPABILITIES\.(\w+)\b/g)) {
        const to = groupOwner.get(match[1] ?? '');
        if (to !== undefined) addEdge(edges, unit.id, to, 'capability', `CAPABILITIES.${match[1] ?? ''}`, file);
      }
    }
  }
  // The mock backend: fragments that load or read another's state.
  for (const api of apis) {
    if (api.mockFile === null || !repo.exists(api.mockFile)) continue;
    const from = api.owner ?? 'core';
    const text = repo.read(api.mockFile);
    const needs = /needs:\s*\[([^\]]*)\]/.exec(text)?.[1] ?? '';
    for (const match of [...needs.matchAll(/(\w+Api)\b/g), ...text.matchAll(/mock\.need\((\w+Api)\)/g)]) {
      const to = apiOwner.get(match[1] ?? '');
      if (to != null) addEdge(edges, from, to, 'mock', `needs ${match[1] ?? ''}`, api.mockFile);
    }
    for (const match of text.matchAll(/\bmock\.(\w+)\b/g)) {
      const to = lent.get(match[1] ?? '');
      if (to !== undefined) addEdge(edges, from, to, 'mock', `mock.${match[1] ?? ''}`, api.mockFile);
    }
  }
  // Realtime actions that wake another feature's lazy fragment.
  for (const api of apis) {
    if (api.owner === null) continue;
    for (const action of api.wakesOn) {
      for (const unit of units) {
        for (const file of unit.files) {
          if (repo.read(file).includes(`type: '${action}'`))
            addEdge(edges, unit.id, api.owner, 'wakes', `'${action}'`, file);
        }
      }
    }
  }
  return [...edges.values()]
    .map((edge) => ({ ...edge, files: [...edge.files].sort() }))
    .sort(
      (a, b) =>
        a.from.localeCompare(b.from) ||
        a.to.localeCompare(b.to) ||
        a.kind.localeCompare(b.kind) ||
        a.via.localeCompare(b.via),
    );
}

// ── Pluggable card sections ───────────────────────────────────────────────────────────────────────

/**
 * Card sections a later wave fills by adding a data source here: `collect` answers the feature's items (empty is
 * fine: the card says `empty`). The AI tools, approvals and resources sections have no source yet.
 */
export interface SectionProvider {
  readonly id: string;
  readonly title: string;
  readonly empty: string;
  readonly collect: (repo: Repo, feature: { readonly id: string; readonly files: readonly string[] }) => Item[];
}

export const SECTION_PROVIDERS: readonly SectionProvider[] = [
  {
    id: 'permissions',
    title: 'Permission atoms',
    empty: 'None: nothing in the tab checks an organisation permission.',
    collect: (repo, feature) =>
      uniqueSorted(
        feature.files.flatMap((file) =>
          [...repo.read(file).matchAll(/\busePermission\('([\w.]+)'\)/g)].map((match) => match[1] ?? ''),
        ),
      ).map((atom) => ({ id: atom, title: atom })),
  },
  {
    id: 'ai-tools',
    title: 'AI tools',
    empty: 'None yet: the template has no AI tool registry yet.',
    collect: () => [],
  },
  {
    id: 'approvals',
    title: 'Approvals',
    empty: 'None yet: the template has no approval registry yet.',
    collect: () => [],
  },
  {
    id: 'resources',
    title: 'Resources',
    empty: 'None yet: the template has no resource registry yet.',
    collect: () => [],
  },
];

// ── Packages and scripts ──────────────────────────────────────────────────────────────────────────

interface PackageJson {
  readonly name?: string;
  readonly description?: string;
  readonly scripts?: Readonly<Record<string, string>>;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
}

export function workspacePackageDirs(repo: Repo): string[] {
  const yaml = repo.read('pnpm-workspace.yaml');
  const block = /^packages:\n((?:\s+-\s+.+\n)+)/m.exec(yaml)?.[1] ?? '';
  const dirs = ['.'];
  for (const match of block.matchAll(/-\s+(\S+)/g)) {
    const pattern = match[1] ?? '';
    if (pattern.endsWith('/*')) {
      const parent = pattern.slice(0, -2);
      for (const file of repo.files(parent).filter((rel) => /^[^/]+\/[^/]+\/package\.json$/.test(rel)))
        dirs.push(file.slice(0, -'/package.json'.length));
    } else if (repo.exists(`${pattern}/package.json`)) dirs.push(pattern);
  }
  return uniqueSorted(dirs);
}

function readPackage(repo: Repo, dir: string): PackageJson {
  return JSON.parse(repo.read(dir === '.' ? 'package.json' : `${dir}/package.json`)) as PackageJson;
}

const BRAND_SYNC_MANIFEST = 'scripts/.brand-sync.manifest.json';

/** Whether brand-sync writes this package's `name` (it is the brand's slug, which the map must not spell out). */
function brandOwnsName(repo: Repo, dir: string): boolean {
  if (!repo.exists(BRAND_SYNC_MANIFEST)) return false;
  const manifest = JSON.parse(repo.read(BRAND_SYNC_MANIFEST)) as {
    files?: Record<string, { keys?: readonly (readonly string[])[] }>;
  };
  const owned = manifest.files?.[dir === '.' ? 'package.json' : `${dir}/package.json`]?.keys ?? [];
  return owned.some((key) => key.length === 1 && key[0] === 'name');
}

/** `name` for a root script, `<dir>#name` for a workspace package's. */
export const scriptKey = (dir: string, name: string): string => (dir === '.' ? name : `${dir}#${name}`);

// ── Everything ────────────────────────────────────────────────────────────────────────────────────

export async function collectMap(root: string): Promise<MapModel> {
  const repo = new Repo(root);
  const { FEATURE_REGISTRY } = (await repo.import('src/app/features/manifests.ts')) as {
    FEATURE_REGISTRY: Readonly<Record<string, ManifestShape>>;
  };
  const { FEATURES } = (await repo.import('config/features.ts')) as { FEATURES: readonly string[] };
  const { CAPABILITIES } = (await repo.import('config/capabilities.ts')) as {
    CAPABILITIES: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  };
  const { ROUTE_SEGMENTS } = (await repo.import('src/app/route-paths.ts')) as {
    ROUTE_SEGMENTS: Readonly<Record<string, string>>;
  };
  const { en } = (await repo.import('src/copy/en/index.ts')) as { en: unknown };
  const { REGISTRIES, REGISTRY_GROUPS } = (await repo.import(
    'scripts/map/registries.ts',
  )) as typeof import('./registries.ts');
  const { GLOSSARY } = (await repo.import('scripts/map/glossary.ts')) as typeof import('./glossary.ts');
  const { SCRIPT_DOCS, SCRIPT_GROUPS } = (await repo.import(
    'scripts/map/script-docs.ts',
  )) as typeof import('./script-docs.ts');
  const { BACKEND_CHECKLISTS, GENERAL_CHECKLISTS } = (await repo.import(
    'scripts/map/backend.ts',
  )) as typeof import('./backend.ts');

  const shipped = new Set(FEATURES);
  const manifests = Object.values(FEATURE_REGISTRY);
  const order = (id: string): number => (shipped.has(id) ? FEATURES.indexOf(id) : FEATURES.length);
  manifests.sort((a, b) => order(a.id) - order(b.id) || a.id.localeCompare(b.id));
  const featureIds = new Set(manifests.map((manifest) => manifest.id));
  const routeOwner = new Map<string, string>();
  for (const manifest of manifests) for (const route of manifest.routes) routeOwner.set(route.id, manifest.id);

  const capabilities = collectCapabilities(repo, CAPABILITIES, featureIds);
  const apis = await collectApis(repo, featureIds, BACKEND_CHECKLISTS);
  const registries = REGISTRIES.filter(
    (entry) => entry.feature === undefined || shipped.has(entry.feature) || featureIds.has(entry.feature),
  );

  const featureDir = (id: string): string => `src/features/${id}`;
  const units: Unit[] = [
    ...manifests.map((manifest) => ({ id: manifest.id, files: repo.sources(featureDir(manifest.id)) })),
    { id: 'core', files: [...repo.sources('src/app'), ...repo.sources('packages/ui/src')] },
  ];
  const edges = collectEdges(repo, units, manifests, apis, capabilities, routeOwner);

  const recipeFiles = repo.files('docs/recipes').filter((file) => file.endsWith('.md') && !file.endsWith('/README.md'));
  const helpFiles = repo.files('help').filter((file) => file.endsWith('.md'));
  const testFiles = [...repo.files('tests'), ...repo.files('src')].filter((file) =>
    /\.(?:test|spec)\.tsx?$/.test(file),
  );
  const registryPaths = registries.map((entry) => ({ entry, abs: entry.path }));

  const features: FeatureModel[] = manifests.map((manifest) => {
    const id = manifest.id;
    const pascal = pascalCase(id);
    const own = repo.sources(featureDir(id));
    const t = (key: string): string => copyText(en, key);
    const ownApis = apis.filter((api) => api.owner === id);
    const existing = (paths: readonly string[]): string[] => paths.filter((rel) => repo.exists(rel));
    const otherLocales = repo
      .files('src/copy')
      .filter((file) => new RegExp(`^src/copy/(?!en/)[\\w-]+/${id}\\.ts$`).test(file));
    const unitDir = `tests/unit/features/${id}`;
    const e2e = testFiles.filter(
      (file) => file.startsWith('tests/e2e/') && new RegExp(`/${id}(?:\\.[\\w-]+)?\\.spec\\.ts$`).test(file),
    );
    const extraTests = id === 'chat' ? ['tests/unit/chat', 'tests/browser/chat', 'tests/e2e/chat'] : [];
    const recipes = recipeFiles.filter((file) => {
      const text = repo.read(file);
      return text.startsWith(`<!-- feature-file: ${id} -->`) || text.includes(`<!-- feature: ${id} -->`);
    });
    const help = helpFiles.filter((file) => {
      const features = /^features:\s*(.+)$/m.exec(repo.read(file).split('\n---')[0] ?? '')?.[1] ?? '';
      return features.split(/[\s,[\]]+/).includes(id);
    });
    const groups = capabilities.filter((group) => group.owner === id);
    const offTests = uniqueSorted(groups.flatMap((group) => group.switches.flatMap((item) => item.offTests)));
    const files: FileLayer[] = [
      { layer: 'Feature folder', paths: existing([`${featureDir(id)}/`]) },
      { layer: 'Manifest', paths: existing([`${featureDir(id)}/feature.ts`]) },
      {
        layer: 'Copy',
        paths: [...existing([`src/copy/en/${id}.ts`, `src/copy/en/${id}.manifest.ts`]), ...otherLocales],
      },
      { layer: 'Contract', paths: ownApis.map((api) => api.file) },
      {
        layer: 'Mock backend',
        paths: uniqueSorted([
          ...ownApis.flatMap((api) => (api.mockFile === null ? [] : [api.mockFile])),
          ...existing([`src/mocks/${id}.mock.ts`]),
        ]),
      },
      {
        layer: 'HTTP backend',
        paths: uniqueSorted(ownApis.flatMap((api) => (api.httpFile === null ? [] : [api.httpFile]))),
      },
      { layer: 'Backend probes', paths: existing([`scripts/check-backend/probes/${id}.ts`]) },
      { layer: 'UI kit', paths: existing([`packages/ui/src/${pascal}/`]) },
      {
        layer: 'Unit tests',
        paths: existing([
          `${unitDir}/`,
          ...extraTests.filter((dir) => !dir.startsWith('tests/e2e')).map((dir) => `${dir}/`),
        ]),
      },
      {
        layer: 'E2E tests',
        paths: [...e2e, ...existing(extraTests.filter((dir) => dir.startsWith('tests/e2e')).map((dir) => `${dir}/`))],
      },
      { layer: 'Docs', paths: [...recipes, ...help] },
    ].filter((layer) => layer.paths.length > 0);

    // Registries it adds to: the manifest's slots, and registry files its code imports or names.
    const consumes = new Set<string>(['features', 'shipped-features']);
    if (manifest.settingsSections?.length) consumes.add('settings-sections');
    if (manifest.commands?.length) consumes.add('palette-commands');
    if (manifest.notificationKinds?.length) consumes.add('notification-kinds');
    if (manifest.search?.length) consumes.add('search-sources');
    if (manifest.links?.length) consumes.add('deep-links');
    if (manifest.overlays?.length) consumes.add('feature-overlays');
    if (manifest.tours?.length) consumes.add('tours');
    if (manifest.prefetch !== undefined) consumes.add('prefetch');
    if (manifest.nav?.badge !== undefined) consumes.add('nav-badges');
    if (manifest.help?.length || help.length > 0) consumes.add('help-articles');
    if (ownApis.length > 0)
      for (const entry of ['feature-apis', 'mock-fragments', 'http-fragments']) consumes.add(entry);
    if (groups.length > 0) consumes.add('capabilities');
    const ownText = own.map((file) => repo.read(file)).join('\n');
    for (const { entry } of registryPaths) {
      if (entry.feature === id) continue;
      const names = entry.exports.filter((name) => name.length >= 4);
      if (names.some((name) => new RegExp(`\\b${name}\\b`).test(ownText))) consumes.add(entry.id);
    }

    return {
      id,
      title: t(manifest.routes[0]?.titleKey ?? `shell.routes.${id}`),
      ships: shipped.has(id),
      routes: manifest.routes.map((route) => ({
        id: route.id,
        path: `/${ROUTE_SEGMENTS[route.id] ?? route.id}${route.optionalParam === undefined ? '' : `/:${route.optionalParam}?`}`,
        devOnly: route.devOnly === true,
      })),
      nav:
        manifest.nav === undefined
          ? null
          : {
              icon: manifest.nav.icon,
              priority: manifest.nav.navPriority,
              end: manifest.nav.end === true,
              badge: manifest.nav.badge !== undefined,
            },
      files,
      apis: ownApis,
      capabilities: groups,
      settingsSections: (manifest.settingsSections ?? []).map((section) => ({
        id: section.id,
        title: t(section.titleKey),
        detail: `order ${String(section.order)}`,
      })),
      commands: (manifest.commands ?? []).map((command) => ({
        id: command.id,
        title: t(command.titleKey),
        detail: command.action.to,
      })),
      notificationKinds: (manifest.notificationKinds ?? []).map((kind) => ({
        id: kind.id,
        title: t(kind.titleKey),
        detail: `subject ${kind.subject}`,
      })),
      searchSources: (manifest.search ?? []).map((source) => ({ id: source.id, title: t(source.titleKey) })),
      links: (manifest.links ?? []).map((link) => ({
        id: link.kind,
        title: `\`/l/${link.kind}/${link.params.map((param) => `<${param}>`).join('/')}\``,
      })),
      overlays: (manifest.overlays ?? []).map((overlay) => ({ id: overlay.id, title: overlay.id })),
      tours: (manifest.tours ?? []).map((tour) => ({
        id: tour.id,
        title: `${String(tour.steps.length)} steps on ${tour.route}`,
      })),
      help: [...(manifest.help ?? [])],
      prefetch: manifest.prefetch !== undefined,
      exposes: registries.filter((entry) => entry.feature === id).map((entry) => entry.id),
      consumes: registries.filter((entry) => consumes.has(entry.id) && entry.feature !== id).map((entry) => entry.id),
      recipes,
      tests: uniqueSorted([...e2e, ...offTests, ...existing([`${unitDir}/`])]),
      sections: SECTION_PROVIDERS.map((provider) => ({
        id: provider.id,
        title: provider.title,
        empty: provider.empty,
        items: provider.collect(repo, { id, files: own }),
      })),
    };
  });

  const packages: PackageModel[] = workspacePackageDirs(repo).map((dir) => {
    const pkg = readPackage(repo, dir);
    return {
      dir,
      name: pkg.name ?? dir,
      brandName: brandOwnsName(repo, dir),
      description: pkg.description ?? '',
      scripts: Object.keys(pkg.scripts ?? {}),
      dependsOn: Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })
        .filter(([, version]) => version.startsWith('workspace:'))
        .map(([name]) => name)
        .sort(),
    };
  });
  const scripts = packages.flatMap((pkg) =>
    Object.entries(readPackage(repo, pkg.dir).scripts ?? {}).map(([name, command]) => {
      const key = scriptKey(pkg.dir, name);
      return { key, command, doc: SCRIPT_DOCS[key] ?? null };
    }),
  );

  return {
    features,
    apis,
    capabilities,
    edges,
    registries,
    registryGroups: REGISTRY_GROUPS,
    glossary: GLOSSARY.filter((term) => term.feature === undefined || featureIds.has(term.feature)),
    scripts,
    scriptDocs: SCRIPT_DOCS,
    scriptGroups: SCRIPT_GROUPS,
    packages,
    generalChecklists: GENERAL_CHECKLISTS,
    backend: BACKEND_CHECKLISTS,
    shipped,
  };
}
