import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from './lib/paths.ts';
import {
  bomProblems,
  cargoBom,
  cargoChecksums,
  licenseOf,
  lockfileIntegrity,
  npmBom,
  npmPurl,
  timestamp,
  type CargoMetadata,
  type PnpmNode,
} from './sbom.ts';

const app = { name: 'Demo', version: '1.2.3' };
const at = '2026-10-16T00:00:00Z';
const sha512 = (seed: string) => Buffer.from(seed.repeat(64).slice(0, 64)).toString('base64');

const tree: PnpmNode[] = [
  {
    dependencies: {
      '@scope/ui': {
        version: '2.0.0',
        path: '/x/ui',
        dependencies: { leaf: { version: '1.0.0', path: '/x/leaf' } },
      },
      leaf: { version: '1.0.0', path: '/x/leaf' },
      local: { version: 'link:../local' },
    },
    optionalDependencies: { fsevents: { version: '2.3.3', path: '/x/fsevents' } },
    devDependencies: { vitest: { version: '5.0.0', path: '/x/vitest' } },
  },
];
const manifests: Readonly<Record<string, Record<string, unknown>>> = {
  '/x/ui': { license: 'MIT', repository: { url: 'git+https://github.com/scope/ui.git' } },
  '/x/leaf': { license: '(MIT OR Apache-2.0)' },
  '/x/fsevents': { license: 'MIT' },
  '/x/vitest': { license: 'MIT' },
};
const lockfile = [
  "lockfileVersion: '9.0'",
  '',
  'packages:',
  '',
  "  '@scope/ui@2.0.0':",
  `    resolution: {integrity: sha512-${sha512('a')}}`,
  '',
  '  leaf@1.0.0:',
  `    resolution: {integrity: sha512-${sha512('b')}}`,
  '',
  'snapshots:',
  '',
  '  other@9.9.9:',
  `    resolution: {integrity: sha512-${sha512('c')}}`,
].join('\n');

describe('sbom: npm', () => {
  const integrity = lockfileIntegrity(lockfile);
  const build = (includeDev: boolean) =>
    npmBom(app, { tree, integrity, manifest: (node) => manifests[node.path ?? ''], includeDev }, at);

  it('reads integrity hashes from the packages section only, as hex', () => {
    expect([...integrity.keys()]).toEqual(['@scope/ui@2.0.0', 'leaf@1.0.0']);
    expect(integrity.get('leaf@1.0.0')).toMatch(/^[0-9a-f]{128}$/);
  });

  it('lists each package once with purl, licence, hash and scope; skips workspace links', () => {
    const bom = build(false);
    expect(bomProblems(bom)).toEqual([]);
    expect(bom.components.map((component) => component.purl)).toEqual([
      'pkg:npm/%40scope/ui@2.0.0',
      'pkg:npm/fsevents@2.3.3',
      'pkg:npm/leaf@1.0.0',
    ]);
    const ui = bom.components.find((component) => component.name === 'ui');
    expect(ui).toMatchObject({
      group: '@scope',
      licenses: [{ expression: 'MIT' }],
      hashes: [{ alg: 'SHA-512' }],
      externalReferences: [{ type: 'vcs', url: 'https://github.com/scope/ui.git' }],
    });
    expect(bom.components.find((component) => component.name === 'fsevents')?.scope).toBe('optional');
  });

  it('records the graph from the app down', () => {
    const bom = build(false);
    const root = bom.metadata.component['bom-ref'];
    expect(bom.dependencies.find((dep) => dep.ref === root)?.dependsOn).toEqual([
      'pkg:npm/%40scope/ui@2.0.0',
      'pkg:npm/fsevents@2.3.3',
      'pkg:npm/leaf@1.0.0',
    ]);
    expect(bom.dependencies.find((dep) => dep.ref === 'pkg:npm/%40scope/ui@2.0.0')?.dependsOn).toEqual([
      'pkg:npm/leaf@1.0.0',
    ]);
  });

  it('adds the build tooling only when asked', () => {
    expect(build(false).components.some((component) => component.name === 'vitest')).toBe(false);
    expect(build(true).components.some((component) => component.name === 'vitest')).toBe(true);
  });

  it('is reproducible: same inputs, same serial number', () => {
    expect(build(false).serialNumber).toBe(build(false).serialNumber);
    expect(build(false).serialNumber).not.toBe(build(true).serialNumber);
  });
});

describe('sbom: cargo', () => {
  const id = (name: string, version: string) =>
    `registry+https://github.com/rust-lang/crates.io-index#${name}@${version}`;
  const root = 'path+file:///repo/src-tauri#app@0.0.0';
  const metadata: CargoMetadata = {
    packages: [
      { id: root, name: 'app', version: '0.0.0', license: null, source: null },
      { id: id('serde', '1.0.0'), name: 'serde', version: '1.0.0', license: 'MIT OR Apache-2.0', source: 'registry' },
      { id: id('old', '0.1.0'), name: 'old', version: '0.1.0', license: 'MIT/Apache-2.0', source: 'registry' },
      { id: id('cc', '1.0.0'), name: 'cc', version: '1.0.0', license: 'MIT', source: 'registry' },
      { id: id('proptest', '1.0.0'), name: 'proptest', version: '1.0.0', license: 'MIT', source: 'registry' },
    ],
    resolve: {
      root,
      nodes: [
        {
          id: root,
          deps: [
            { pkg: id('serde', '1.0.0'), dep_kinds: [{ kind: null }] },
            { pkg: id('cc', '1.0.0'), dep_kinds: [{ kind: 'build' }] },
            { pkg: id('proptest', '1.0.0'), dep_kinds: [{ kind: 'dev' }] },
          ],
        },
        { id: id('serde', '1.0.0'), deps: [{ pkg: id('old', '0.1.0'), dep_kinds: [{ kind: null }] }] },
        { id: id('old', '0.1.0'), deps: [] },
        { id: id('cc', '1.0.0'), deps: [] },
        { id: id('proptest', '1.0.0'), deps: [] },
      ],
    },
  };
  const checksums = cargoChecksums(
    [
      '[[package]]',
      'name = "serde"',
      'version = "1.0.0"',
      'source = "registry"',
      `checksum = "${'ab'.repeat(32)}"`,
    ].join('\n'),
  );

  it('walks normal and build dependencies, never dev ones, with checksums and SPDX licences', () => {
    const bom = cargoBom(app, metadata, checksums, at);
    expect(bomProblems(bom)).toEqual([]);
    expect(bom.components.map((component) => component.purl)).toEqual([
      'pkg:cargo/cc@1.0.0',
      'pkg:cargo/old@0.1.0',
      'pkg:cargo/serde@1.0.0',
    ]);
    expect(bom.components.find((component) => component.name === 'serde')?.hashes).toEqual([
      { alg: 'SHA-256', content: 'ab'.repeat(32) },
    ]);
    expect(bom.components.find((component) => component.name === 'old')?.licenses).toEqual([
      { expression: 'MIT OR Apache-2.0' },
    ]);
  });

  it('reads every checksum of the real Cargo.lock', () => {
    const lock = readFileSync(path.join(REPO_ROOT, 'src-tauri', 'Cargo.lock'), 'utf8');
    const registry = lock.split('[[package]]').filter((block) => block.includes('source = "registry+')).length;
    expect(cargoChecksums(lock).size).toBe(registry);
  });
});

describe('sbom: shared', () => {
  it('turns licence fields into SPDX expressions or names', () => {
    expect(licenseOf('Apache-2.0 WITH LLVM-exception')).toEqual([{ expression: 'Apache-2.0 WITH LLVM-exception' }]);
    expect(licenseOf([{ type: 'MIT' }, { type: 'BSD-3-Clause' }])).toEqual([{ expression: 'MIT OR BSD-3-Clause' }]);
    expect(licenseOf('SEE LICENSE IN LICENSE.md')).toEqual([{ license: { name: 'SEE LICENSE IN LICENSE.md' } }]);
    expect(licenseOf(undefined)).toBeUndefined();
  });

  it('encodes scoped npm purls', () => {
    expect(npmPurl('@tauri-apps/api', '2.12.1')).toBe('pkg:npm/%40tauri-apps/api@2.12.1');
  });

  it('takes the timestamp from SOURCE_DATE_EPOCH (reproducible builds)', () => {
    expect(timestamp({ SOURCE_DATE_EPOCH: '1760572800' })).toBe('2025-10-16T00:00:00Z');
  });

  it('reports dangling dependency refs', () => {
    const bom = npmBom(app, { tree, integrity: new Map(), manifest: () => undefined, includeDev: false }, at);
    const broken = { ...bom, dependencies: [...bom.dependencies, { ref: 'pkg:npm/ghost@1.0.0', dependsOn: [] }] };
    expect(bomProblems(broken)).toEqual(['dependency ref pkg:npm/ghost@1.0.0 is not a component']);
  });
});
