import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { brand } from '#brand';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mustParseColor, toHex } from '../tools/vite-plugin-brand/color.ts';
import type { BrandConfig } from '../brand/types.ts';
import {
  assetColorWarnings,
  auditRepo,
  brandExamples,
  fixHint,
  offPaletteColors,
  paletteColors,
  brandNeedles,
  brandOwnedFiles,
  PERSONAL_PATTERN,
  PERSONAL_WORDS,
  PROTOCOL_LITERALS,
  protocolLines,
  type AuditFinding,
} from './brand-audit.ts';
import { projectFolderOf } from '../brand/derive.ts';
import { brandNames } from './lib/brand-names.ts';
import { GENERATED_HEADER, regionEnd, regionStart } from './lib/generated.ts';
import { MANIFEST_PATH, serializeManifest } from './lib/manifest.ts';
import { makeTempDir, runScript } from './lib/testing.ts';

const names = brandNames(brand);
/** The brand's project data folder, never spelled in this file (the audit would find it here too). */
const folder = projectFolderOf(brand.app);
const accent = toHex(mustParseColor(brand.color.accent.light));
const family = brand.typography.fonts.sans.family;
/** Built at runtime from the encoded list, so this file never contains a personal identifier itself. */
const personal = PERSONAL_WORDS[0] ?? '';

const files: Record<string, string> = {
  // Leaks that must be found.
  'src/leak.ts': `export const title = '${names.appName}';\n`,
  'src/theme.css': `.x {\n  color: ${accent.toUpperCase()};\n}\n`,
  'src/font.css': `.x { font-family: '${family.toLowerCase()}'; }\n`,
  'src/personal.ts': `// ping ${personal}\n`,
  // The project data folder spelled out in product code (a path, and a quoted segment) is a leak; a lookalike is not.
  'src/folder-path.ts': `export const plans = '${folder}/plans';\n`,
  'src/folder-segment.ts': `export const dir = path.join(root, '${folder}', 'sync');\n`,
  'src/folder-lookalike.ts': `export const a = '${folder}ish/x'; export const b = styles${folder};\n`,
  'brand/notes.ts': `// owner: ${personal}\n`,
  'src-tauri/tauri.conf.json': `${JSON.stringify(
    {
      productName: names.appName,
      app: { windows: [{ label: 'main', title: names.appName, url: `${names.slug}://x` }] },
    },
    null,
    2,
  )}\n`,
  'docs/native-builds.md': `# Doc\n\n${names.appName} outside\n\n${regionStart('install')}\n${names.appName} inside\n${regionEnd('install')}\n`,
  'docs/rebranding.md': [
    '# Rebranding',
    '<!-- brand-example -->',
    '',
    '```ts',
    `name: '${names.appName}'`,
    '```',
    '',
    '```ts',
    `unmarked: '${names.appName}'`,
    '```',
    `personal ids are allowed in docs: ${personal}`,
    '',
  ].join('\n'),
  'untracked.txt': `${names.identifier}\n`,
  // A GENERATED header is not an exemption: only manifest-listed files are.
  'src/fake-generated.ts': `// ${GENERATED_HEADER}\nexport const t = '${names.appName}';\n`,
  // An unclosed example fence would otherwise exempt the rest of the doc.
  'docs/unclosed.md': ['# Doc', '<!-- brand-example -->', '```ts', 'example', `leak ${names.appName}`, ''].join('\n'),
  [`src/${personal}-notes.ts`]: 'export {};\n',
  [`docs/${personal}-notes.md`]: 'names in docs paths are allowed\n',
  // Fixture brands that are not active are ordinary files.
  'tests/fixtures/brands/other.ts': `export const n = '${names.appName}';\n`,
  // Allowed or not a match.
  'brand/brand.config.ts': `export const n = '${names.appName}'; // ${accent}\n`,
  // The active brand file (BRAND_FILE / --brand) and its assets/ are the brand's own, wherever they live.
  'tests/fixtures/brands/active.ts': `export const n = '${names.appName}'; // ${accent}\n`,
  'tests/fixtures/brands/assets/icon.svg': `<svg><title>${names.appName}</title></svg>\n`,
  'packaging/linux/app.desktop': `# ${GENERATED_HEADER}\nName=${names.appName}\n`,
  'src-tauri/brand.gen.json': `{ "bg": "${accent}" }\n`,
  'pnpm-lock.yaml': `${names.appName}\n`,
  'licenses/THIRD-PARTY-NOTICES.txt': `${names.appName}\n`,
  'src/ok.ts': `export const a = '${names.appName}ication'; // #ffffff, https://example.com/x\n`,
  'ignored.log': `${names.appName}\n`,
  // The project's own records: the licence's copyright line, the private ledger and plans.
  NOTICE: `${names.appName}\nCopyright 2026 ${personal}\n`,
  'LEDGER.md': `# ${names.appName} ledger, built on ${personal}'s machines\n`,
  'docs/design/plan.md': `# ${names.appName}\n`,
  // An npm scope spelled like the compacted name is the project's package identity, not a leak.
  'src/scope.ts': `import { x } from '@${names.slug.replaceAll('-', '')}/sdk';\n`,
  // Only those names: a look-alike outside the set is audited.
  'NOTICE.md': `${names.appName}\n`,
  // A wire-schema id the hub plugin shares: only its listed constant's declaration line is exempt.
  'packages/sdk/src/hub/spend.ts': [
    `export const HUB_SPEND_SCHEMA = '${names.slug.replaceAll('-', '')}.spend';`,
    `export const OTHER_SCHEMA = '${names.slug.replaceAll('-', '')}.spend';`,
    `// HUB_SPEND_SCHEMA is '${names.slug.replaceAll('-', '')}.spend'`,
    '',
  ].join('\n'),
  '.gitignore': 'ignored.log\n',
};

describe('brand-audit', () => {
  const tmp = makeTempDir('brand-audit');
  let findings: AuditFinding[] = [];
  const at = (file: string): AuditFinding[] => findings.filter((f) => f.file === file);

  beforeAll(() => {
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(tmp.dir, file)), { recursive: true });
      writeFileSync(path.join(tmp.dir, file), content);
    }
    writeFileSync(
      path.join(tmp.dir, 'assets.bin'),
      Buffer.concat([Buffer.from(names.appName), Buffer.from([0, 1, 2])]),
    );
    mkdirSync(path.join(tmp.dir, 'scripts'), { recursive: true });
    writeFileSync(
      path.join(tmp.dir, MANIFEST_PATH),
      serializeManifest({
        files: {
          'packaging/linux/app.desktop': { whole: true },
          'src-tauri/brand.gen.json': { whole: true },
          'src-tauri/tauri.conf.json': { keys: [['productName'], ['app', 'windows', '[label=main]', 'title']] },
          'docs/native-builds.md': { regions: ['install'] },
        },
        dirs: [],
        releases: {},
      }),
    );
    const git = (...args: string[]) => execFileSync('git', args, { cwd: tmp.dir, stdio: 'ignore' });
    git('init', '-q');
    git(
      'add',
      '--',
      ...Object.keys(files).filter((f) => f !== 'untracked.txt' && f !== 'ignored.log'),
      'assets.bin',
      MANIFEST_PATH,
    );
    findings = auditRepo({ root: tmp.dir, brand, brandFile: path.join(tmp.dir, 'tests/fixtures/brands/active.ts') });
  });
  afterAll(() => {
    tmp.cleanup();
  });

  it('finds planted identity, color and font literals', () => {
    expect(at('src/leak.ts')).toEqual([{ file: 'src/leak.ts', line: 1, label: 'app name', match: names.appName }]);
    expect(at('src/theme.css').map((f) => f.line)).toEqual([2]);
    expect(at('src/font.css').map((f) => f.label)).toEqual(['font family']);
    expect(at('untracked.txt').map((f) => f.label)).toContain('identifier');
  });

  it("finds the default brand's project data folder spelled in code, but not lookalikes or its derivation", () => {
    expect(at('src/folder-path.ts').map((f) => f.label)).toEqual(['project folder']);
    expect(at('src/folder-segment.ts').map((f) => f.label)).toEqual(['project folder']);
    expect(at('src/folder-lookalike.ts')).toEqual([]);
    expect(fixHint({ file: 'src/folder-path.ts', label: 'project folder' })).toMatch(/projectFolderOf/);
  });

  it('finds personal identifiers everywhere except docs/, in contents and in file names', () => {
    expect(at('src/personal.ts').map((f) => f.label)).toEqual(['personal identifier']);
    expect(at('brand/notes.ts').map((f) => f.label)).toEqual(['personal identifier']);
    expect(findings.some((f) => f.file === 'docs/rebranding.md' && f.label === 'personal identifier')).toBe(false);
    expect(at(`src/${personal}-notes.ts`)).toEqual([
      { file: `src/${personal}-notes.ts`, line: 0, label: 'personal identifier in path', match: personal },
    ]);
    expect(at(`docs/${personal}-notes.md`)).toEqual([]);
    // Assembled at runtime for the same reason as `personal` above.
    expect(PERSONAL_PATTERN.test(`net ${['192', '168', '1', '20'].join('.')}`)).toBe(true);
  });

  it('skips brand/, the active brand file, manifest-owned files/keys/regions, the lockfile and its licence data, binaries, ignored files, the project records', () => {
    for (const file of [
      'brand/brand.config.ts',
      'tests/fixtures/brands/active.ts',
      'tests/fixtures/brands/assets/icon.svg',
      'packaging/linux/app.desktop',
      'src-tauri/brand.gen.json',
      'pnpm-lock.yaml',
      'licenses/THIRD-PARTY-NOTICES.txt',
      'assets.bin',
      'ignored.log',
      'NOTICE',
      'LEDGER.md',
      'docs/design/plan.md',
      'src/scope.ts',
    ]) {
      expect(at(file)).toEqual([]);
    }
    expect(at('NOTICE.md').map((f) => f.label)).toEqual(['app name']);
    // Only the hand-owned key of the partially generated JSON is reported.
    expect(at('src-tauri/tauri.conf.json').map((f) => f.match)).toEqual([names.slug]);
    expect(at('docs/native-builds.md').map((f) => f.line)).toEqual([3]);
  });

  it('exempts the active brand file only: other fixture brands, and the same file when inactive, are audited', () => {
    expect(at('tests/fixtures/brands/other.ts').map((f) => f.label)).toContain('app name');
    const inactive = auditRepo({ root: tmp.dir, brand, files: ['tests/fixtures/brands/active.ts'] });
    expect(inactive.map((f) => f.label)).toEqual(
      expect.arrayContaining(['app name', `brand color ${brand.color.accent.light}`]),
    );
    const owned = brandOwnedFiles('/repo', '/repo/brand.ts');
    expect([owned('brand.ts'), owned('assets/x.svg'), owned('src/brand.ts')]).toEqual([true, true, false]);
    expect(brandOwnedFiles('/repo', '/elsewhere/brand.ts')('assets/x.svg')).toBe(false);
  });

  it("exempts only a listed protocol literal's own declaration line", () => {
    expect(at('packages/sdk/src/hub/spend.ts').map((f) => f.line)).toEqual([2, 3]);
    expect(PROTOCOL_LITERALS.every((literal) => literal.reason.length > 0)).toBe(true);
    const listed = [{ file: 'a.ts', constant: 'A_SCHEMA', reason: 'r' }];
    expect([
      ...protocolLines('a.ts', "export const A_SCHEMA = 'x.y';\nexport const A_SCHEMA = 'x.y' + z;", listed),
    ]).toEqual([1]);
    expect([...protocolLines('b.ts', "export const A_SCHEMA = 'x.y';", listed)]).toEqual([]);
  });

  it('audits files whose only claim to being generated is the GENERATED header', () => {
    expect(at('src/fake-generated.ts')).toEqual([
      { file: 'src/fake-generated.ts', line: 2, label: 'app name', match: names.appName },
    ]);
  });

  it('skips only closed fenced blocks marked as brand examples', () => {
    expect(at('docs/rebranding.md').map((f) => f.line)).toEqual([9]);
    expect([...brandExamples(files['docs/rebranding.md'] ?? '').lines]).toEqual([4, 5, 6]);
    expect(at('docs/unclosed.md').map((f) => `${String(f.line)} ${f.label}`)).toEqual([
      '2 unclosed brand-example fence',
      '5 app name',
    ]);
  });

  it('ignores word-embedded names, pure white and reserved example hosts', () => {
    expect(at('src/ok.ts')).toEqual([]);
  });

  it('CLI exits 1 and lists file:line findings', () => {
    const result = runScript('brand-audit.ts', ['--root', tmp.dir]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`src/leak.ts:1: app name "${names.appName}"`);
    expect(result.stderr).toContain('src/personal.ts:1: personal identifier');
    expect(result.stderr).toContain(`src/${personal}-notes.ts: personal identifier in path`);
  });
});

/** A second identity, built from the active brand so it stays valid when the default brand changes. */
const nimbus: BrandConfig = {
  ...brand,
  app: {
    ...brand.app,
    name: 'Nimbus Relay',
    identifier: 'io.nimbuslabs.relay',
    publisher: 'Nimbus Labs',
    homepage: 'https://www.nimbuslabs.io/about',
  },
  color: { ...brand.color, accent: { light: '#3346b8', dark: '#9aacff' } },
  typography: {
    ...brand.typography,
    fonts: {
      sans: { ...brand.typography.fonts.sans, family: 'Quicksand Variable' },
      mono: { ...brand.typography.fonts.mono, family: 'ui-monospace', source: { kind: 'system' } },
      display: { ...brand.typography.fonts.display, family: 'ui-serif', source: { kind: 'system' } },
    },
  },
};

/** Labels of the needles that match `text`. */
const hits = (config: BrandConfig, text: string): string[] =>
  [
    ...new Set(
      brandNeedles(config)
        .filter((n) => n.pattern.test(text))
        .map((n) => n.label),
    ),
  ].sort();

describe('brand-audit needles', () => {
  it('catches lowercase, uppercase and hyphenated spellings of a multi-word app name', () => {
    expect(hits(nimbus, "db: 'nimbusrelay'")).toEqual(['app name']);
    expect(hits(nimbus, 'IMAGE=NIMBUSRELAY')).toEqual(['app name']);
    // Slug and package name coincide (one needle after dedupe).
    expect(hits(nimbus, 'NIMBUS-RELAY')).toEqual(['slug']);
    expect(hits(nimbus, 'Nimbus-Relay')).toEqual(['slug']);
    expect(hits(nimbus, 'nimbusrelayish')).toEqual([]);
  });

  it('keeps a one-word app name case-sensitive (its lowercase form is an ordinary word)', () => {
    const single: BrandConfig = { ...nimbus, app: { ...nimbus.app, name: 'Echo' } };
    expect(hits(single, 'Echo')).toEqual(['app name']);
    expect(hits(single, 'ECHO')).toEqual([]);
  });

  it('catches a brand color with an alpha suffix and as rgb() channels, but not longer hex runs', () => {
    expect(hits(nimbus, 'color: #3346B8;')).toEqual(['brand color #3346b8']);
    expect(hits(nimbus, "'#3346b8cc'")).toEqual(['brand color #3346b8']);
    expect(hits(nimbus, 'rgb(51 70 184)')).toEqual(['brand color #3346b8']);
    expect(hits(nimbus, 'rgba(51, 70, 184, 0.5)')).toEqual(['brand color #3346b8']);
    expect(hits(nimbus, 'rgb(51 70 1840)')).toEqual([]);
    expect(hits(nimbus, '#3346b8cc0')).toEqual([]);
  });

  it('hunts a variable family by its plain name too, and never a CSS generic family', () => {
    expect(hits(nimbus, "font-family: 'quicksand variable'")).toEqual(['font family']);
    expect(hits(nimbus, 'font-family: Quicksand, sans-serif')).toEqual(['font family']);
    expect(hits(nimbus, '@fontsource-variable/quicksand')).toEqual([]);
    expect(hits(nimbus, 'font-family: ui-monospace, monospace')).toEqual([]);
    const system: BrandConfig = {
      ...nimbus,
      typography: {
        ...nimbus.typography,
        fonts: { ...nimbus.typography.fonts, sans: { ...nimbus.typography.fonts.sans, family: 'system-ui' } },
      },
    };
    expect(brandNeedles(system).filter((n) => n.label === 'font family')).toEqual([]);
  });

  it('hunts the homepage host (minus www.) and its subdomains, but not lookalikes or reserved hosts', () => {
    expect(hits(nimbus, 'see https://nimbuslabs.io/x')).toEqual(['homepage host']);
    expect(hits(nimbus, 'api.nimbuslabs.io')).toEqual(['homepage host']);
    expect(hits(nimbus, 'mail me at ops@nimbuslabs.io')).toEqual(['homepage host']);
    expect(hits(nimbus, 'notnimbuslabs.io my-nimbuslabs.io nimbuslabs.iox')).toEqual([]);
    const reserved: BrandConfig = { ...nimbus, app: { ...nimbus.app, homepage: 'https://www.example.com' } };
    expect(brandNeedles(reserved).some((n) => n.label.startsWith('homepage'))).toBe(false);
  });

  it('hunts the owner path on shared code hosts instead of the whole host', () => {
    const hosted: BrandConfig = { ...nimbus, app: { ...nimbus.app, homepage: 'https://github.com/nimbus-labs/relay' } };
    expect(hits(hosted, 'https://github.com/nimbus-labs/relay/issues')).toEqual(['homepage']);
    expect(hits(hosted, 'https://github.com/tauri-apps/tauri')).toEqual([]);
    expect(hits(hosted, 'https://github.com/nimbus-labs-fork/x')).toEqual([]);
  });
});

describe('brand-audit fix hints', () => {
  it.each([
    ['src/mocks/dashboard.mock.ts', 'app name', /rename it in the mock/],
    ['src/copy/en/shell.ts', 'app name', /\{appName\}/],
    ['src/app/title.ts', 'app name', /read it from the brand/],
    ['tests/unit/x.test.ts', 'slug', /brand under test/],
    ['packages/ui/src/Button/Button.module.css', `brand color ${accent}`, /var\(--color-<role>\)/],
    ['packages/ui/src/x.css', 'font family', /--font-/],
    ['docs/guide.md', 'app name', /brand-example/],
    ['src/x.ts', 'personal identifier', /never ship/],
  ])('%s, %s: says how to fix it', (file, label, hint) => {
    expect(fixHint({ file, label })).toMatch(hint);
  });
});

describe('brand-audit custom art colours', () => {
  const palette = paletteColors(brand);

  it('holds every role, syntax and chart colour as opaque hex (echoes add nothing new)', () => {
    expect(palette.has(accent)).toBe(true);
    expect([...palette].every((hex) => /^#[0-9a-f]{6}$/.test(hex))).toBe(true);
  });

  it('flags only colours outside the palette, never pure black or white', () => {
    const svg = `<svg><path fill="${accent.toUpperCase()}"/><path fill="#123457"/><path fill="#fff" stroke="#000000"/></svg>`;
    expect(offPaletteColors(svg, palette)).toEqual(['#123457']);
  });

  it('warns per art file whose colours left the palette, naming both ways out', () => {
    const art: Record<string, string> = { 'icon.svg': '<svg fill="#123457"/>', 'logo.svg': `<svg fill="${accent}"/>` };
    const withArt: BrandConfig = { ...brand, assets: { iconSvg: 'icon.svg', logoSvg: 'logo.svg' } };
    const warnings = assetColorWarnings(withArt, (file) => art[file]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^assets\.iconSvg \(brand\/assets\/icon\.svg\) uses #123457/);
    expect(warnings[0]).toMatch(/Update the art .* or remove assets\.iconSvg/);
    expect(assetColorWarnings({ ...brand, assets: {} }, (file) => art[file])).toEqual([]);
  });
});
