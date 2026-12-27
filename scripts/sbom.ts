/**
 * sbom — the release's software bill of materials, as CycloneDX 1.6 JSON: one for the npm packages (what the web
 * bundle and the app's frontend ship) and one for the Cargo crates (the native shell). Dependency-free: it reads
 * what the package managers already know.
 *
 *  - npm: `pnpm ls --json --depth Infinity --prod` (the tree as installed), each package's own package.json for its
 *    licence, and the lockfile's integrity hashes (SHA-512). `--include-dev` adds the build tooling.
 *  - Cargo: `cargo metadata --locked` (licences, the resolved graph; dev-dependencies excluded, every target
 *    platform included) and Cargo.lock's checksums (SHA-256). Needs cargo (the host, the builder image, CI).
 * Each component has a purl (`pkg:npm/…`, `pkg:cargo/…`), a bom-ref (the purl), its licence (an SPDX expression,
 * or the name the package gives) and, when known, its hash; `dependencies` is the graph. Reproducible: the
 * timestamp is `SOURCE_DATE_EPOCH` when set, and the serial number is derived from the content.
 *
 * Usage: node scripts/sbom.ts [--out <dir>] [--only npm|cargo] [--include-dev]
 *                             [--npm-json <file>] [--cargo-metadata <file>]
 *   writes <out>/<slug>-<version>-npm.cdx.json and <slug>-<version>-cargo.cdx.json (default out: dist/sbom)
 */
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { slugOf } from '../brand/derive.ts';
import { loadBrand } from './lib/load-brand.ts';
import { readPackageInfo, REPO_ROOT } from './lib/paths.ts';

export const SPEC_VERSION = '1.6';
const TOOL = { name: 'scripts/sbom.ts', version: '1' } as const;

export interface CdxLicense {
  readonly expression?: string;
  readonly license?: { readonly name: string };
}

export interface CdxComponent {
  readonly type: 'library' | 'application';
  readonly 'bom-ref': string;
  readonly name: string;
  readonly group?: string;
  readonly version: string;
  readonly purl: string;
  readonly licenses?: readonly CdxLicense[];
  readonly hashes?: readonly { readonly alg: 'SHA-256' | 'SHA-512'; readonly content: string }[];
  readonly scope?: 'required' | 'optional';
  readonly externalReferences?: readonly { readonly type: 'vcs' | 'website'; readonly url: string }[];
}

export interface CdxDependency {
  readonly ref: string;
  readonly dependsOn: readonly string[];
}

export interface CdxBom {
  readonly bomFormat: 'CycloneDX';
  readonly specVersion: string;
  readonly serialNumber: string;
  readonly version: 1;
  readonly metadata: {
    readonly timestamp: string;
    readonly tools: {
      readonly components: readonly { readonly type: 'application'; readonly name: string; readonly version: string }[];
    };
    readonly component: {
      readonly type: 'application';
      readonly 'bom-ref': string;
      readonly name: string;
      readonly version: string;
    };
  };
  readonly components: readonly CdxComponent[];
  readonly dependencies: readonly CdxDependency[];
}

export interface AppInfo {
  readonly name: string;
  readonly version: string;
}

// ── shared ─────────────────────────────────────────────────────────────────────────────────────────

/** An SPDX expression as CycloneDX wants it; legacy `MIT/Apache-2.0` becomes `MIT OR Apache-2.0`. */
export function licenseOf(raw: unknown): CdxLicense[] | undefined {
  const text =
    typeof raw === 'string'
      ? raw
      : Array.isArray(raw)
        ? raw
            .map((entry: unknown) =>
              typeof entry === 'string' ? entry : ((entry as { type?: unknown }).type as string | undefined),
            )
            .filter((entry): entry is string => typeof entry === 'string')
            .join(' OR ')
        : typeof raw === 'object' && raw !== null && typeof (raw as { type?: unknown }).type === 'string'
          ? (raw as { type: string }).type
          : '';
  const normalized = text.trim().replaceAll('/', ' OR ');
  if (normalized === '') return undefined;
  // A plausible SPDX expression: ids (letters, digits, . - +), operators and parentheses only.
  if (/^[\w.+-]+(?:\s+(?:OR|AND|WITH)\s+[\w.+-]+|\s*[()]\s*)*$/.test(normalized.replaceAll(/[()]/g, ' ').trim()))
    return [{ expression: normalized }];
  return [{ license: { name: normalized } }];
}

/** `pkg:npm/%40scope/name@1.0.0` (the scope's @ percent-encoded, as the purl spec asks). */
export function npmPurl(name: string, version: string): string {
  const encoded = name.startsWith('@') ? `%40${name.slice(1)}` : name;
  return `pkg:npm/${encoded}@${encodeURIComponent(version)}`;
}

export const cargoPurl = (name: string, version: string): string => `pkg:cargo/${name}@${encodeURIComponent(version)}`;

/** A UUID (version 8 layout: custom) from a hash of the content, so the same inputs give the same serial number. */
function contentUuid(content: string): string {
  const hex = createHash('sha256').update(content).digest('hex');
  const variant = ((Number.parseInt(hex.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function timestamp(env: NodeJS.ProcessEnv = process.env): string {
  const epoch = env['SOURCE_DATE_EPOCH'];
  const date = epoch !== undefined && /^\d+$/.test(epoch) ? new Date(Number(epoch) * 1000) : new Date();
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function assembleBom(
  app: AppInfo,
  ecosystem: 'npm' | 'cargo',
  components: readonly CdxComponent[],
  dependencies: readonly CdxDependency[],
  at: string,
): CdxBom {
  const sorted = [...components].sort((a, b) => a['bom-ref'].localeCompare(b['bom-ref']));
  const deps = [...dependencies]
    .map((dep) => ({ ref: dep.ref, dependsOn: [...new Set(dep.dependsOn)].sort() }))
    .sort((a, b) => a.ref.localeCompare(b.ref));
  const rootRef = `${app.name}@${app.version}#${ecosystem}`;
  const body = JSON.stringify({ rootRef, sorted, deps });
  return {
    bomFormat: 'CycloneDX',
    specVersion: SPEC_VERSION,
    serialNumber: `urn:uuid:${contentUuid(body)}`,
    version: 1,
    metadata: {
      timestamp: at,
      tools: { components: [{ type: 'application', ...TOOL }] },
      component: { type: 'application', 'bom-ref': rootRef, name: app.name, version: app.version },
    },
    components: sorted,
    dependencies: deps,
  };
}

// ── npm ────────────────────────────────────────────────────────────────────────────────────────────

/** One node of `pnpm ls --json` output. */
export interface PnpmNode {
  readonly version?: string;
  readonly path?: string;
  readonly resolved?: string;
  readonly dependencies?: Readonly<Record<string, PnpmNode>>;
  readonly devDependencies?: Readonly<Record<string, PnpmNode>>;
  readonly optionalDependencies?: Readonly<Record<string, PnpmNode>>;
}

/** `name@version` → SHA-512 hex, from pnpm-lock.yaml's `packages:` section (`resolution: {integrity: sha512-…}`). */
export function lockfileIntegrity(lockfile: string): Map<string, string> {
  const out = new Map<string, string>();
  const lines = lockfile.split('\n');
  const start = lines.indexOf('packages:');
  if (start === -1) return out;
  let key: string | undefined;
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break; // the next top-level section
    const header = /^ {2}'?([^'\s][^']*?)'?:\s*$/.exec(line);
    if (header) {
      key = header[1];
      continue;
    }
    const integrity = /^ {4}resolution: \{integrity: sha512-([A-Za-z0-9+/=]+)/.exec(line);
    if (integrity && key !== undefined) out.set(key, Buffer.from(integrity[1] ?? '', 'base64').toString('hex'));
  }
  return out;
}

export interface NpmInputs {
  readonly tree: readonly PnpmNode[];
  readonly integrity: ReadonlyMap<string, string>;
  /** The package.json of an installed package (its licence, repository). */
  readonly manifest: (node: PnpmNode) => Record<string, unknown> | undefined;
  readonly includeDev: boolean;
}

export function npmBom(app: AppInfo, inputs: NpmInputs, at: string): CdxBom {
  const components = new Map<string, CdxComponent>();
  const edges = new Map<string, Set<string>>();
  const rootRef = `${app.name}@${app.version}#npm`;
  const children = (node: PnpmNode, top: boolean): [string, PnpmNode, boolean][] => [
    ...Object.entries(node.dependencies ?? {}).map(
      ([name, child]) => [name, child, false] as [string, PnpmNode, boolean],
    ),
    ...Object.entries(node.optionalDependencies ?? {}).map(
      ([name, child]) => [name, child, true] as [string, PnpmNode, boolean],
    ),
    ...(top && inputs.includeDev
      ? Object.entries(node.devDependencies ?? {}).map(
          ([name, child]) => [name, child, false] as [string, PnpmNode, boolean],
        )
      : []),
  ];
  const visit = (parentRef: string, node: PnpmNode, top: boolean): void => {
    for (const [name, child, optional] of children(node, top)) {
      if (child.version === undefined || child.version.startsWith('link:')) continue;
      const ref = npmPurl(name, child.version);
      const parentEdges = edges.get(parentRef) ?? new Set<string>();
      parentEdges.add(ref);
      edges.set(parentRef, parentEdges);
      if (components.has(ref)) continue;
      const manifest = inputs.manifest(child);
      const slash = name.indexOf('/');
      const hash = inputs.integrity.get(`${name}@${child.version}`);
      const repository = manifest?.['repository'];
      const repoUrl =
        typeof repository === 'string'
          ? repository
          : typeof repository === 'object' && repository !== null
            ? (repository as { url?: unknown }).url
            : undefined;
      const licenses = licenseOf(manifest?.['license'] ?? manifest?.['licenses']);
      components.set(ref, {
        type: 'library',
        'bom-ref': ref,
        ...(name.startsWith('@') && slash > 0
          ? { group: name.slice(0, slash), name: name.slice(slash + 1) }
          : { name }),
        version: child.version,
        purl: ref,
        ...(licenses ? { licenses } : {}),
        ...(hash ? { hashes: [{ alg: 'SHA-512' as const, content: hash }] } : {}),
        ...(optional ? { scope: 'optional' as const } : {}),
        ...(typeof repoUrl === 'string' && /^(?:git\+)?https:\/\//.test(repoUrl)
          ? { externalReferences: [{ type: 'vcs' as const, url: repoUrl.replace(/^git\+/, '') }] }
          : {}),
      });
      edges.set(ref, edges.get(ref) ?? new Set());
      visit(ref, child, false);
    }
  };
  for (const root of inputs.tree) visit(rootRef, root, true);
  const dependencies = [...edges].map(([ref, set]) => ({ ref, dependsOn: [...set] }));
  return assembleBom(app, 'npm', [...components.values()], dependencies, at);
}

// ── Cargo ──────────────────────────────────────────────────────────────────────────────────────────

export interface CargoMetadata {
  readonly packages: readonly {
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly license: string | null;
    readonly license_file?: string | null;
    readonly source: string | null;
    readonly repository?: string | null;
  }[];
  readonly resolve: {
    readonly root: string | null;
    readonly nodes: readonly {
      readonly id: string;
      readonly deps: readonly {
        readonly pkg: string;
        readonly dep_kinds: readonly { readonly kind: 'dev' | 'build' | null }[];
      }[];
    }[];
  };
}

/** `name@version` → SHA-256 hex, from Cargo.lock's `checksum` lines. */
export function cargoChecksums(lock: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const block of lock.split('[[package]]').slice(1)) {
    const name = /^name = "([^"]+)"/m.exec(block)?.[1];
    const version = /^version = "([^"]+)"/m.exec(block)?.[1];
    const checksum = /^checksum = "([0-9a-f]{64})"/m.exec(block)?.[1];
    if (name && version && checksum) out.set(`${name}@${version}`, checksum);
  }
  return out;
}

export function cargoBom(
  app: AppInfo,
  metadata: CargoMetadata,
  checksums: ReadonlyMap<string, string>,
  at: string,
): CdxBom {
  const root = metadata.resolve.root;
  if (root === null) throw new Error('cargo metadata has no root package (run it on src-tauri/Cargo.toml)');
  const packages = new Map(metadata.packages.map((pkg) => [pkg.id, pkg]));
  const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]));
  const rootRef = `${app.name}@${app.version}#cargo`;
  const refOf = (id: string): string => {
    const pkg = packages.get(id);
    if (pkg === undefined) throw new Error(`cargo metadata: unknown package ${id}`);
    return id === root ? rootRef : cargoPurl(pkg.name, pkg.version);
  };
  const reached = new Set<string>([root]);
  const queue = [root];
  const edges = new Map<string, Set<string>>();
  while (queue.length > 0) {
    const id = queue.shift() as string;
    const deps = (nodes.get(id)?.deps ?? []).filter((dep) => dep.dep_kinds.some((kind) => kind.kind !== 'dev'));
    edges.set(refOf(id), new Set(deps.map((dep) => refOf(dep.pkg))));
    for (const dep of deps) {
      if (reached.has(dep.pkg)) continue;
      reached.add(dep.pkg);
      queue.push(dep.pkg);
    }
  }
  const components: CdxComponent[] = [];
  for (const id of reached) {
    if (id === root) continue;
    const pkg = packages.get(id);
    if (pkg === undefined) continue;
    const ref = refOf(id);
    const licenses = licenseOf(pkg.license ?? (pkg.license_file ? 'see license file' : ''));
    const checksum = checksums.get(`${pkg.name}@${pkg.version}`);
    components.push({
      type: 'library',
      'bom-ref': ref,
      name: pkg.name,
      version: pkg.version,
      purl: ref,
      ...(licenses ? { licenses } : {}),
      ...(checksum ? { hashes: [{ alg: 'SHA-256' as const, content: checksum }] } : {}),
      ...(pkg.repository?.startsWith('https://') === true
        ? { externalReferences: [{ type: 'vcs' as const, url: pkg.repository }] }
        : {}),
    });
  }
  const dependencies = [...edges].map(([ref, set]) => ({ ref, dependsOn: [...set] }));
  return assembleBom(app, 'cargo', components, dependencies, at);
}

// ── validation (tests and every run) ───────────────────────────────────────────────────────────────

/** Structural problems: required fields, purls, unique bom-refs, dependency refs that resolve. */
export function bomProblems(bom: CdxBom): string[] {
  const problems: string[] = [];
  if (bom.specVersion !== SPEC_VERSION) problems.push(`specVersion ${bom.specVersion}, expected ${SPEC_VERSION}`);
  if (!/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(bom.serialNumber))
    problems.push(`serialNumber ${bom.serialNumber} is not a urn:uuid`);
  const refs = new Set<string>([bom.metadata.component['bom-ref']]);
  for (const component of bom.components) {
    if (refs.has(component['bom-ref'])) problems.push(`duplicate bom-ref ${component['bom-ref']}`);
    refs.add(component['bom-ref']);
    if (!/^pkg:(?:npm|cargo)\/[^@\s]+@[^@\s]+$/.test(component.purl)) problems.push(`bad purl ${component.purl}`);
    if (component.name === '' || component.version === '') problems.push(`${component.purl}: name and version`);
    for (const hash of component.hashes ?? []) {
      const length = hash.alg === 'SHA-256' ? 64 : 128;
      if (!new RegExp(`^[0-9a-f]{${String(length)}}$`).test(hash.content))
        problems.push(`${component.purl}: bad ${hash.alg}`);
    }
  }
  for (const dep of bom.dependencies) {
    if (!refs.has(dep.ref)) problems.push(`dependency ref ${dep.ref} is not a component`);
    for (const target of dep.dependsOn) if (!refs.has(target)) problems.push(`${dep.ref} → unknown ${target}`);
  }
  return problems;
}

// ── CLI ────────────────────────────────────────────────────────────────────────────────────────────

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8'));
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      only: { type: 'string' },
      'include-dev': { type: 'boolean', default: false },
      'npm-json': { type: 'string' },
      'cargo-metadata': { type: 'string' },
    },
  });
  if (values.only !== undefined && values.only !== 'npm' && values.only !== 'cargo')
    throw new Error('--only must be npm or cargo');
  const { brand } = await loadBrand();
  const app = { name: brand.app.name, version: readPackageInfo().version };
  const prefix = `${slugOf(brand.app.name)}-${app.version}`;
  const outDir = path.resolve(values.out ?? path.join(REPO_ROOT, 'dist', 'sbom'));
  mkdirSync(outDir, { recursive: true });
  const at = timestamp();
  const boms: [string, CdxBom][] = [];

  if (values.only !== 'cargo') {
    const tree = (
      values['npm-json'] === undefined
        ? JSON.parse(
            execFileSync(
              'pnpm',
              ['ls', '--json', '--depth', 'Infinity', ...(values['include-dev'] ? [] : ['--prod'])],
              { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
            ),
          )
        : readJson(values['npm-json'])
    ) as PnpmNode[];
    const integrity = lockfileIntegrity(readFileSync(path.join(REPO_ROOT, 'pnpm-lock.yaml'), 'utf8'));
    const manifest = (node: PnpmNode) => {
      if (node.path === undefined) return undefined;
      try {
        return readJson(path.join(node.path, 'package.json')) as Record<string, unknown>;
      } catch {
        return undefined;
      }
    };
    boms.push([
      `${prefix}-npm.cdx.json`,
      npmBom(app, { tree, integrity, manifest, includeDev: values['include-dev'] }, at),
    ]);
  }
  if (values.only !== 'npm') {
    const manifestPath = path.join(REPO_ROOT, 'src-tauri', 'Cargo.toml');
    const metadata = (
      values['cargo-metadata'] === undefined
        ? JSON.parse(
            execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--manifest-path', manifestPath], {
              cwd: REPO_ROOT,
              encoding: 'utf8',
              maxBuffer: 256 * 1024 * 1024,
            }),
          )
        : readJson(values['cargo-metadata'])
    ) as CargoMetadata;
    const checksums = cargoChecksums(readFileSync(path.join(REPO_ROOT, 'src-tauri', 'Cargo.lock'), 'utf8'));
    boms.push([`${prefix}-cargo.cdx.json`, cargoBom(app, metadata, checksums, at)]);
  }

  let failed = false;
  for (const [file, bom] of boms) {
    const problems = bomProblems(bom);
    if (problems.length > 0) {
      failed = true;
      console.error(`sbom: ${file} is invalid:\n  - ${problems.join('\n  - ')}`);
      continue;
    }
    writeFileSync(path.join(outDir, file), `${JSON.stringify(bom, null, 2)}\n`);
    const unlicensed = bom.components.filter((component) => component.licenses === undefined).length;
    console.log(
      `sbom: ${path.relative(process.cwd(), path.join(outDir, file))} — ${String(bom.components.length)} components` +
        (unlicensed > 0 ? `, ${String(unlicensed)} without a declared licence` : ''),
    );
  }
  if (failed) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
