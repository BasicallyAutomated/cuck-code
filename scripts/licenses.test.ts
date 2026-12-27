import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EXCEPTIONS, SHIPPED_ALLOW } from '../config/licenses.ts';
import {
  APP_NOTICES,
  declaredLicence,
  evaluate,
  fileLicence,
  filesForTerms,
  formatProblems,
  installedPackages,
  judge,
  linkedPackageIds,
  normalizeText,
  npmInventory,
  POLICY,
  policyErrors,
  registryErrors,
  renderNotices,
  shippedKeys,
  type CrateSnapshot,
  type Dependency,
  type NoticesArtifact,
  type Policy,
} from './licenses.ts';
import { REPO_ROOT } from './lib/paths.ts';
import { makeTempDir } from './lib/testing.ts';

const dep = (declared: string | undefined, over: Partial<Dependency> = {}): Dependency => ({
  ecosystem: 'npm',
  name: 'pkg',
  version: '1.0.0',
  scope: 'shipped',
  declared,
  ...over,
});

/** The terms a package is used under, or the problems' reasons. */
function outcome(d: Dependency, policy: Policy = POLICY): string[] {
  const verdict = judge(d, policy);
  return verdict.ok ? verdict.terms.slice() : verdict.problems.map((p) => `✗ ${p.term}: ${p.why}`);
}

describe('judge: shipped code', () => {
  it('passes permissive licences and picks the preferred side of a choice', () => {
    expect(outcome(dep('MIT'))).toEqual(['MIT']);
    expect(outcome(dep('mit'))).toEqual(['MIT']);
    expect(outcome(dep('MIT OR Apache-2.0'))).toEqual(['MIT']);
    expect(outcome(dep('Apache-2.0 OR MIT'))).toEqual(['MIT']);
    expect(outcome(dep('Zlib OR Apache-2.0 OR MIT'))).toEqual(['MIT']);
    expect(outcome(dep('MIT/Apache-2.0'))).toEqual(['MIT']);
    expect(outcome(dep('(MIT AND Zlib)'))).toEqual(['MIT', 'Zlib']);
    expect(outcome(dep('Apache-2.0 WITH LLVM-exception'))).toEqual(['Apache-2.0 WITH LLVM-exception']);
    expect(outcome(dep('OFL-1.1'))).toEqual(['OFL-1.1']);
  });

  it('passes a dual licence whose other side is copyleft, under the permissive side', () => {
    expect(outcome(dep('(MIT OR GPL-3.0-or-later)'))).toEqual(['MIT']);
    expect(outcome(dep('MIT OR Apache-2.0 OR LGPL-2.1-or-later'))).toEqual(['MIT']);
    expect(outcome(dep('MPL-2.0 OR MIT'))).toEqual(['MIT']);
  });

  it('denies strong copyleft and non-commercial licences, with the reason', () => {
    expect(outcome(dep('GPL-3.0-only'))[0]).toMatch(/^✗ GPL-3.0-only: GPL is strong copyleft/);
    expect(outcome(dep('GPL-2.0+'))[0]).toMatch(/GPL is strong copyleft/);
    expect(outcome(dep('GPL-2.0 WITH Classpath-exception-2.0'))[0]).toMatch(/GPL is strong copyleft/);
    expect(outcome(dep('AGPL-3.0-or-later'))[0]).toMatch(/network copyleft/);
    expect(outcome(dep('SSPL-1.0'))[0]).toMatch(/SSPL/);
    expect(outcome(dep('BUSL-1.1'))[0]).toMatch(/Business Source/);
    expect(outcome(dep('CC-BY-NC-4.0'))[0]).toMatch(/NonCommercial/);
    expect(outcome(dep('CC-BY-ND-4.0'))[0]).toMatch(/NoDerivatives/);
    expect(outcome(dep('MIT AND GPL-2.0-only'))).toHaveLength(2);
    expect(outcome(dep('UNLICENSED'))[0]).toMatch(/proprietary/);
  });

  it('asks for a reviewed exception for weak copyleft and attribution licences', () => {
    expect(outcome(dep('MPL-2.0'))[0]).toMatch(/^✗ MPL-2.0: MPL-2.0 is file-level copyleft/);
    expect(outcome(dep('LGPL-3.0-only'))[0]).toMatch(/dynamically linked/);
    expect(outcome(dep('CC-BY-4.0'))[0]).toMatch(/attribution/);
    const policy: Policy = {
      ...POLICY,
      exceptions: [
        { ecosystem: 'npm', package: 'pkg', licence: 'MPL-2.0', scope: 'shipped', reason: 'r', obligation: 'o' },
      ],
    };
    const used = new Set<object>();
    const verdict = judge(dep('MPL-2.0'), policy, used);
    expect(verdict.ok && verdict.exceptions).toEqual(policy.exceptions);
    expect(used.has(policy.exceptions[0] as object)).toBe(true);
    // The exception names the package: another package with the same licence still fails.
    expect(judge(dep('MPL-2.0', { name: 'other' }), policy).ok).toBe(false);
    // …and the licence: the same package under another review licence still fails.
    expect(judge(dep('LGPL-2.1-only'), policy).ok).toBe(false);
  });

  it('reports packages without a usable licence, and unknown ids', () => {
    expect(outcome(dep(undefined))).toEqual(['✗ (none): no licence declared']);
    expect(outcome(dep(''))).toEqual(['✗ (none): no licence declared']);
    expect(outcome(dep('SEE LICENSE IN LICENSE.md'))[0]).toMatch(/not an SPDX expression/);
    expect(outcome(dep('WTFPL'))[0]).toMatch(/not on the allowlist/);
  });

  it('applies an override only to the exact version it names', () => {
    const policy: Policy = {
      ...POLICY,
      overrides: [{ ecosystem: 'npm', package: 'pkg', version: '1.0.0', licence: 'MIT', evidence: 'README' }],
    };
    expect(outcome(dep(undefined), policy)).toEqual(['MIT']);
    expect(judge(dep(undefined, { version: '1.0.1' }), policy).ok).toBe(false);
  });

  it('accepts the permissive licences the coding workspace (Wave 5) brings', () => {
    // CodeMirror 6 and Lezer, xterm.js, Ink and its tree, portable-pty and its crates.
    for (const licence of ['MIT', 'ISC', '(MIT OR CC0-1.0)', 'BSD-2-Clause OR Apache-2.0', 'MIT OR Apache-2.0']) {
      expect(judge(dep(licence)).ok, licence).toBe(true);
      expect(judge(dep(licence, { ecosystem: 'crate' })).ok, licence).toBe(true);
    }
  });
});

describe('judge: banned packages', () => {
  it('refuses HyperFormula and Handsontable by name whatever licence they declare, saying what to use instead', () => {
    for (const name of [
      'hyperformula',
      '@hyperformula/core',
      'handsontable',
      '@handsontable/react',
      'react-handsontable',
    ]) {
      for (const scope of ['shipped', 'dev'] as const) {
        const verdict = judge(dep('MIT', { name, scope }));
        expect(verdict.ok, `${name} (${scope})`).toBe(false);
        if (verdict.ok) continue;
        expect(verdict.problems[0]?.why).toMatch(/banned by name/);
        expect(verdict.problems[0]?.fix).toMatch(/src\/lib\/sheets|packages\/ui\/src\/Spreadsheet/);
      }
    }
    expect(outcome(dep('GPL-3.0-only', { name: 'hyperformula' }))[0]).toMatch(/GPL-3\.0 or a paid commercial licence/);
    expect(outcome(dep('SEE LICENSE IN LICENSE.txt', { name: 'handsontable' }))[0]).toMatch(/non-commercial use only/);
  });

  it('bans no look-alike and no crate of the same name', () => {
    expect(judge(dep('MIT', { name: 'hyperformula-lite-clone' })).ok).toBe(true);
    expect(judge(dep('MIT', { name: 'handsontable', ecosystem: 'crate' })).ok).toBe(true);
  });

  it('cannot be undone by an exception', () => {
    const policy: Policy = {
      ...POLICY,
      exceptions: [
        {
          ecosystem: 'npm',
          package: 'hyperformula',
          licence: 'GPL-3.0-only',
          scope: 'dev',
          reason: 'test',
          obligation: 'test',
        },
      ],
    };
    expect(judge(dep('GPL-3.0-only', { name: 'hyperformula', scope: 'dev' }), policy).ok).toBe(false);
  });
});

describe('judge: dev tools', () => {
  const dev = (declared: string): Dependency => dep(declared, { scope: 'dev' });

  it('allows review licences without an exception', () => {
    expect(outcome(dev('MPL-2.0'))).toEqual(['MPL-2.0']);
    expect(outcome(dev('CC-BY-4.0'))).toEqual(['CC-BY-4.0']);
  });

  it('needs a dev exception for GPL, and refuses AGPL-class licences outright', () => {
    expect(outcome(dev('GPL-3.0-only'))[0]).toMatch(/dev-scope exception/);
    const exceptions = [
      { ecosystem: 'npm', package: 'pkg', licence: 'GPL-3.0-only', scope: 'dev', reason: 'r', obligation: 'o' },
      { ecosystem: 'npm', package: 'pkg', licence: 'AGPL-3.0-only', scope: 'dev', reason: 'r', obligation: 'o' },
    ] as const;
    const policy: Policy = { ...POLICY, exceptions };
    expect(outcome(dev('GPL-3.0-only'), policy)).toEqual(['GPL-3.0-only']);
    expect(outcome(dev('AGPL-3.0-only'), policy)[0]).toMatch(/refused even in dev tools/);
    expect(policyErrors(policy)).toEqual([
      expect.stringMatching(/AGPL-3.0-only\): AGPL-3.0-only cannot be excepted for dev code/),
    ]);
    // The same GPL exception does not reach shipped code.
    expect(judge(dep('GPL-3.0-only'), policy).ok).toBe(false);
  });
});

describe('the policy', () => {
  it('has no entry that cannot work', () => {
    expect(policyErrors()).toEqual([]);
  });

  it('flags exceptions that are unnecessary or impossible', () => {
    const base = { ecosystem: 'npm', package: 'p', reason: 'r', obligation: 'o' } as const;
    const errors = policyErrors({
      ...POLICY,
      exceptions: [
        { ...base, licence: 'MIT', scope: 'shipped' },
        { ...base, licence: 'GPL-3.0-only', scope: 'shipped' },
        { ...base, licence: 'MPL-2.0', scope: 'dev' },
        { ...base, licence: 'MPL-2.0', scope: 'shipped', reason: ' ' },
      ],
    });
    expect(errors).toEqual([
      expect.stringMatching(/MIT is on the allowlist/),
      expect.stringMatching(/cannot be excepted for shipped code/),
      expect.stringMatching(/dev tools may use MPL-2.0 without an exception/),
      expect.stringMatching(/needs a reason and an obligation/),
    ]);
  });

  it('matches scripts/deny.toml: the same allowlist (fonts aside) and the same crate exceptions', () => {
    const toml = readFileSync(path.join(REPO_ROOT, 'scripts/deny.toml'), 'utf8');
    const licenses = toml.slice(toml.indexOf('[licenses]'), toml.indexOf('[licenses.private]'));
    const allow = /^allow = \[([\s\S]*?)^\]/m.exec(licenses)?.[1] ?? '';
    const listed = [...allow.matchAll(/^\s*"([^"]+)"/gm)].map((m) => m[1]);
    expect(listed.sort()).toEqual(SHIPPED_ALLOW.filter((id) => id !== 'OFL-1.1').sort());
    const excepted = [...licenses.matchAll(/\{ crate = "([^"]+)", allow = \["([^"]+)"\] \}/g)].map(
      (m) => `${m[1] ?? ''} ${m[2] ?? ''}`,
    );
    const configured = EXCEPTIONS.filter((e) => e.ecosystem === 'crate').map((e) => `${e.package} ${e.licence}`);
    expect(excepted.sort()).toEqual(configured.sort());
  });
});

describe('licence metadata and files', () => {
  it('reads package.json licence fields, old forms included', () => {
    expect(declaredLicence({ license: 'MIT' })).toBe('MIT');
    expect(declaredLicence({ license: { type: 'ISC', url: 'x' } })).toBe('ISC');
    expect(declaredLicence({ licenses: [{ type: 'MIT' }] })).toBe('MIT');
    expect(declaredLicence({ licenses: [{ type: 'MIT' }, { type: 'Apache-2.0' }] })).toBe('(MIT) OR (Apache-2.0)');
    expect(declaredLicence({})).toBeUndefined();
  });

  it('names the licence a file is for, and keeps only the files for the licence used', () => {
    expect(fileLicence('LICENSE')).toBeUndefined();
    expect(fileLicence('LICENSE.md')).toBeUndefined();
    expect(fileLicence('NOTICE')).toBeUndefined();
    expect(fileLicence('LICENSE-MIT')).toBe('MIT');
    expect(fileLicence('LICENSE-APACHE.md')).toBe('Apache-2.0');
    expect(fileLicence('LICENSE.BSD')).toBe('BSD-');
    expect(fileLicence('LICENSE-0BSD')).toBe('0BSD');
    expect(fileLicence('UNLICENSE')).toBe('Unlicense');
    expect(fileLicence('COPYING.LGPL')).toBe('LGPL-');
    const files = ['LICENSE-MIT', 'LICENSE-APACHE', 'NOTICE', 'COPYRIGHT'].map((name) => ({ name, text: name }));
    expect(filesForTerms(files, ['MIT']).map((f) => f.name)).toEqual(['LICENSE-MIT', 'NOTICE', 'COPYRIGHT']);
    expect(filesForTerms(files, ['MIT', 'Apache-2.0'])).toHaveLength(4);
  });

  it('normalises line endings, BOM and trailing spaces', () => {
    expect(normalizeText('\uFEFF  Copyright  \r\nline \r\n\r\n')).toBe('Copyright\nline');
  });
});

// ── A fake pnpm install ─────────────────────────────────────────────────────────────────────────────

const temps: (() => void)[] = [];
afterEach(() => {
  temps.splice(0).forEach((cleanup) => {
    cleanup();
  });
});

interface FakePackage {
  readonly name: string;
  readonly version: string;
  readonly license?: string;
  readonly author?: string;
  readonly dependencies?: readonly string[];
  readonly optional?: readonly string[];
  readonly files?: Readonly<Record<string, string>>;
}

/**
 * node_modules/.pnpm/<name@version>/node_modules/<name> plus sibling links to its dependencies, like pnpm. `members`
 * adds workspace packages (directory → their `dependencies`), each with its own node_modules links.
 */
function fakeInstall(
  rootDeps: readonly string[],
  devDeps: readonly string[],
  packages: readonly FakePackage[],
  members: Readonly<Record<string, readonly string[]>> = {},
): string {
  const { dir, cleanup } = makeTempDir('licenses');
  temps.push(cleanup);
  const store = path.join(dir, 'node_modules', '.pnpm');
  mkdirSync(store, { recursive: true });
  const location = (name: string): string => {
    const pkg = packages.find((p) => p.name === name);
    if (pkg === undefined) throw new Error(name);
    return path.join(store, `${name.replace('/', '+')}@${pkg.version}`, 'node_modules', name);
  };
  for (const pkg of packages) {
    const at = location(pkg.name);
    mkdirSync(at, { recursive: true });
    const manifest = {
      name: pkg.name,
      version: pkg.version,
      license: pkg.license,
      author: pkg.author,
      dependencies: Object.fromEntries((pkg.dependencies ?? []).map((d) => [d, '*'])),
      optionalDependencies: Object.fromEntries((pkg.optional ?? []).map((d) => [d, '*'])),
    };
    writeFileSync(path.join(at, 'package.json'), JSON.stringify(manifest));
    for (const [file, text] of Object.entries(pkg.files ?? {})) writeFileSync(path.join(at, file), text);
    const siblings = path.resolve(at, ...pkg.name.split('/').map(() => '..'));
    for (const d of pkg.dependencies ?? []) {
      mkdirSync(path.dirname(path.join(siblings, d)), { recursive: true });
      symlinkSync(location(d), path.join(siblings, d));
    }
  }
  const link = (memberDir: string, d: string): void => {
    mkdirSync(path.dirname(path.join(memberDir, 'node_modules', d)), { recursive: true });
    symlinkSync(location(d), path.join(memberDir, 'node_modules', d));
  };
  for (const d of [...rootDeps, ...devDeps]) link(dir, d);
  for (const [member, deps] of Object.entries(members)) {
    const memberDir = path.join(dir, member);
    mkdirSync(memberDir, { recursive: true });
    deps.forEach((d) => {
      link(memberDir, d);
    });
    const memberManifest = { name: member, dependencies: Object.fromEntries(deps.map((d) => [d, '*'])) };
    writeFileSync(path.join(memberDir, 'package.json'), JSON.stringify(memberManifest));
  }
  const manifest = {
    name: 'root',
    dependencies: Object.fromEntries(rootDeps.map((d) => [d, '*'])),
    devDependencies: Object.fromEntries(devDeps.map((d) => [d, '*'])),
  };
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest));
  mkdirSync(path.join(dir, 'licenses', 'texts'), { recursive: true });
  writeFileSync(path.join(dir, 'licenses', 'texts', 'MIT.txt'), 'MIT TEXT');
  return dir;
}

const EMPTY_SNAPSHOT: CrateSnapshot = { generated: '', crates: [], texts: {} };

/** A fake install has the app (the root) only, unless a test adds members and artifacts. */
const appOnly = (root: string): ReturnType<typeof npmInventory> => npmInventory(root, [APP_NOTICES]);

describe('the npm inventory', () => {
  const packages: FakePackage[] = [
    {
      name: 'app-lib',
      version: '1.0.0',
      license: 'MIT',
      dependencies: ['@scope/util'],
      optional: ['absent'],
      files: { LICENSE: 'Copyright A\n\nMIT' },
    },
    {
      name: '@scope/util',
      version: '2.0.0',
      license: 'MIT OR Apache-2.0',
      author: 'B <b@example.com>',
      files: { 'LICENSE-MIT': 'Copyright B\nMIT', 'LICENSE-APACHE': 'APACHE' },
    },
    { name: 'twin', version: '1.0.0', license: 'MIT', author: 'C', files: { LICENSE: 'Copyright A\n\nMIT' } },
    { name: 'bare', version: '0.1.0', license: 'MIT', author: 'D (https://d.example)' },
    { name: 'tool', version: '3.0.0', license: 'MPL-2.0', dependencies: ['tool-dep'] },
    { name: 'tool-dep', version: '1.0.0', license: 'CC-BY-4.0' },
  ];

  it('splits shipped (dependencies and what they reach) from dev', () => {
    const root = fakeInstall(['app-lib', 'twin', 'bare'], ['tool'], packages);
    expect([...installedPackages(root).keys()].sort()).toHaveLength(6);
    expect([...shippedKeys(root, [APP_NOTICES])].sort()).toEqual([
      '@scope/util@2.0.0',
      'app-lib@1.0.0',
      'bare@0.1.0',
      'twin@1.0.0',
    ]);
    const scopes = Object.fromEntries(appOnly(root).packages.map((p) => [p.name, p.scope]));
    expect(scopes).toEqual({
      '@scope/util': 'shipped',
      'app-lib': 'shipped',
      bare: 'shipped',
      twin: 'shipped',
      tool: 'dev',
      'tool-dep': 'dev',
    });
  });

  it('writes notices: shared texts once, only the licence used, the canonical text when a package has none', () => {
    const root = fakeInstall(['app-lib', 'twin', 'bare'], ['tool'], packages);
    const policy: Policy = { ...POLICY, exceptions: [], overrides: [] };
    const evaluation = evaluate(appOnly(root), EMPTY_SNAPSHOT, root, policy, []);
    expect(formatProblems(evaluation)).toEqual([]);
    const text = renderNotices(evaluation.notices, root);
    expect(text).toContain('PART 1. Web and desktop interface: npm packages (4)');
    expect(text).toContain('app-lib 1.0.0 - MIT\ntwin 1.0.0 - MIT\n' + '-'.repeat(80) + '\n\nCopyright A\n\nMIT');
    expect(text).toContain('@scope/util 2.0.0 - MIT OR Apache-2.0 (used under MIT)');
    expect(text).not.toContain('APACHE');
    expect(text).toContain('bare 0.1.0 - MIT\n' + '-'.repeat(80) + '\n\nCopyright (c) D\n\nMIT TEXT');
    expect(text).not.toContain('tool');
  });

  it('fails on a shipped package outside the policy, and on unused exceptions', () => {
    const root = fakeInstall(['tool'], [], packages);
    const policy: Policy = {
      ...POLICY,
      exceptions: [
        { ecosystem: 'npm', package: 'gone', licence: 'MPL-2.0', scope: 'shipped', reason: 'r', obligation: 'o' },
      ],
      overrides: [],
    };
    const lines = formatProblems(evaluate(appOnly(root), EMPTY_SNAPSHOT, root, policy, []));
    expect(lines).toEqual([
      '  ✗ tool-dep@1.0.0 (npm, shipped)',
      '      licence: CC-BY-4.0',
      expect.stringMatching(/^ {6}why: {5}CC-BY requires visible attribution/),
      expect.stringMatching(/^ {6}do: /),
      '  ✗ tool@3.0.0 (npm, shipped)',
      '      licence: MPL-2.0',
      expect.stringMatching(/^ {6}why: {5}MPL-2.0 is file-level copyleft/),
      expect.stringMatching(/^ {6}do: {6}find a permissively licensed alternative, or add a reviewed EXCEPTIONS entry/),
      '  ✗ EXCEPTIONS npm gone (MPL-2.0, shipped) matched nothing: remove it',
    ]);
  });
});

describe('notices per shipped artifact', () => {
  const server: NoticesArtifact = {
    id: 'server',
    packageDir: 'server',
    file: 'server/THIRD-PARTY-NOTICES.txt',
    subject: 'This server',
    npmPart: 'Reference server: npm packages',
    native: false,
  };
  const packages: FakePackage[] = [
    { name: 'ui-lib', version: '1.0.0', license: 'MIT', files: { LICENSE: 'UI LICENCE' } },
    { name: 'shared', version: '1.0.0', license: 'MIT', files: { LICENSE: 'SHARED LICENCE' } },
    { name: 'http-lib', version: '2.0.0', license: 'MIT', dependencies: ['http-dep'], files: { LICENSE: 'HTTP' } },
    { name: 'http-dep', version: '1.0.0', license: 'ISC', files: { LICENSE: 'HTTP DEP' } },
    { name: 'tool', version: '3.0.0', license: 'MPL-2.0' },
  ];
  const crate = { name: 'a-crate', version: '1.0.0', license: 'MIT', authors: ['E'], ships: true, files: [] };
  const snapshot: CrateSnapshot = { generated: '', crates: [crate], texts: {} };
  const asset = { name: 'Some data', version: '', licence: 'MIT', holders: 'F', source: 's', usedFor: 'u' };
  const install = (): string =>
    fakeInstall(['ui-lib', 'shared'], ['tool'], packages, { server: ['http-lib', 'shared'] });

  it('ships each package with the artifacts whose dependencies reach it; dev tools with none, judged all the same', () => {
    const root = install();
    const inventory = npmInventory(root, [APP_NOTICES, server]);
    expect(Object.fromEntries(inventory.packages.map((p) => [p.name, [p.scope, ...p.artifacts].join(' ')]))).toEqual({
      'ui-lib': 'shipped app',
      shared: 'shipped app server',
      'http-lib': 'shipped server',
      'http-dep': 'shipped server',
      tool: 'dev',
    });
    const policy: Policy = { ...POLICY, exceptions: [], overrides: [] };
    const { verdicts } = evaluate(inventory, EMPTY_SNAPSHOT, root, policy, []);
    expect(verdicts.map((v) => `${v.dep.name} ${v.dep.scope} ${String(v.ok)}`).sort()).toEqual([
      'http-dep shipped true',
      'http-lib shipped true',
      'shared shipped true',
      'tool dev true',
      'ui-lib shipped true',
    ]);
  });

  it("writes the app's notices without the server's packages, and the server's without the app's, crates or assets", () => {
    const root = install();
    const policy: Policy = { ...POLICY, exceptions: [], overrides: [] };
    const inventory = npmInventory(root, [APP_NOTICES, server]);
    const evaluation = evaluate(inventory, snapshot, root, policy, [asset]);
    const app = renderNotices(evaluation.notices, root, APP_NOTICES);
    expect(app).toContain('This application includes');
    expect(app).toContain('PART 1. Web and desktop interface: npm packages (2)');
    expect(app).toContain('shared 1.0.0 - MIT');
    expect(app).not.toMatch(/http-lib|http-dep|HTTP/);
    expect(app).toContain('PART 2. Desktop application: Rust crates (1)');
    expect(app).toContain('PART 3. Other components and data (1)');
    // Adding the server changes nothing in the app's notices.
    const alone = evaluate(appOnly(root), snapshot, root, policy, [asset]);
    expect(renderNotices(alone.notices, root, APP_NOTICES)).toBe(app);

    const text = renderNotices(evaluation.notices, root, server);
    expect(text).toContain('This server includes');
    expect(text).toContain('PART 1. Reference server: npm packages (3)');
    expect(text).toMatch(/http-dep 1\.0\.0 - ISC[\s\S]*http-lib 2\.0\.0 - MIT[\s\S]*shared 1\.0\.0 - MIT/);
    expect(text).not.toMatch(/ui-lib|PART 2|a-crate|Some data/);
  });

  it('fails when an artifact names a package that is not there', () => {
    const root = fakeInstall(['ui-lib'], [], packages);
    expect(() => npmInventory(root, [APP_NOTICES, server])).toThrow(
      /server\/package\.json not found, so the server artifact ships nothing: remove its entry from NOTICES_ARTIFACTS/,
    );
  });
});

describe('crates', () => {
  it('reports a snapshot that does not match Cargo.lock', () => {
    const root = fakeInstall([], [], []);
    mkdirSync(path.join(root, 'src-tauri'));
    writeFileSync(
      path.join(root, 'src-tauri', 'Cargo.lock'),
      '[[package]]\nname = "serde"\nversion = "1.0.0"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n',
    );
    const snapshot: CrateSnapshot = {
      generated: '',
      crates: [{ name: 'old', version: '0.1.0', license: 'MIT', authors: [], ships: true, files: [] }],
      texts: {},
    };
    const { errors } = evaluate(appOnly(root), snapshot, root, POLICY, []);
    expect(errors.find((e) => e.includes('does not match'))).toMatch(
      /not in the snapshot: serde@1.0.0; no longer locked: old@0.1.0 → run pnpm licenses:gen/,
    );
  });

  it('counts as linked only normal dependencies of the root, stopping at proc-macros', () => {
    const pkg = (id: string, kind = 'lib') => ({
      id,
      name: id,
      version: '1.0.0',
      source: 'registry+https://github.com/rust-lang/crates.io-index',
      license: 'MIT',
      license_file: null,
      authors: [],
      manifest_path: '',
      targets: [{ kind: [kind] }],
    });
    const edge = (to: string, kind: string | null) => ({ pkg: to, dep_kinds: [{ kind }] });
    const linked = linkedPackageIds({
      packages: [pkg('root'), pkg('lib'), pkg('macro', 'proc-macro'), pkg('syn'), pkg('builder'), pkg('tester')],
      resolve: {
        root: 'root',
        nodes: [
          {
            id: 'root',
            deps: [edge('lib', null), edge('macro', null), edge('builder', 'build'), edge('tester', 'dev')],
          },
          { id: 'macro', deps: [edge('syn', null)] },
        ],
      },
    });
    expect([...linked].sort()).toEqual(['lib', 'root']);
  });
});

describe('package rules: the rich-text editor stays on open-source Tiptap', () => {
  it('refuses Tiptap Pro and cloud packages whatever they declare, in shipped code and dev tools alike', () => {
    for (const name of ['@tiptap-pro/extension-ai', '@tiptap-pro/extension-comments', '@tiptap-cloud/provider']) {
      for (const scope of ['shipped', 'dev'] as const) {
        const verdict = judge(dep('MIT', { name, scope }));
        expect(verdict.ok, `${name} (${scope})`).toBe(false);
        if (verdict.ok) continue;
        expect(verdict.problems[0]?.fix).toContain('docs/recipes/use-the-rich-text-editor.md');
      }
    }
    const pro = judge(dep('SEE LICENSE IN LICENSE.md', { name: '@tiptap-pro/extension-export' }));
    expect(pro.ok ? [] : pro.problems.map((problem) => problem.why)).toEqual([
      expect.stringContaining('Tiptap Pro extensions are paid, closed-source'),
    ]);
  });

  it('allows @tiptap packages only under MIT', () => {
    expect(outcome(dep('MIT', { name: '@tiptap/core' }))).toEqual(['MIT']);
    expect(outcome(dep('Apache-2.0', { name: '@tiptap/extension-something' }))).toEqual([
      expect.stringContaining('every open-source Tiptap package is MIT'),
    ]);
    expect(outcome(dep(undefined, { name: '@tiptap/extension-something' }))[0]).toContain('✗ (none)');
  });

  it('every @tiptap package installed today passes', () => {
    const tiptap = npmInventory().packages.filter((pkg) => pkg.name.startsWith('@tiptap'));
    expect(tiptap.length).toBeGreaterThan(5);
    for (const pkg of tiptap) {
      expect(judge(dep(declaredLicence(pkg.manifest), { name: pkg.name, scope: pkg.scope })).ok, pkg.name).toBe(true);
    }
  });

  it("refuses Tiptap's private registry in a lockfile or an .npmrc", () => {
    expect(
      registryErrors([
        { file: '.npmrc', text: 'save-exact=true\n@tiptap-pro:registry=https://registry.tiptap.dev/\n' },
        { file: 'pnpm-lock.yaml', text: 'packages:\n  x:\n    resolution: {tarball: https://example.com/x.tgz}\n' },
      ]),
    ).toEqual([expect.stringMatching(/^\.npmrc:2 names a banned registry: Tiptap's private registry/)]);
    const lockfile = readFileSync(path.join(REPO_ROOT, 'pnpm-lock.yaml'), 'utf8');
    expect(registryErrors([{ file: 'pnpm-lock.yaml', text: lockfile }])).toEqual([]);
  });
});
