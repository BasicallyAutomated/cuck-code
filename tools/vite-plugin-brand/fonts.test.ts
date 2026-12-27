// The active brand (honours BRAND_FILE) is only checked for consistency; every literal expectation below runs
// against fixture brands and a throwaway Fontsource-style package, so a rebrand cannot break this suite.
import { brand as activeBrand } from '#brand';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { BrandConfig, FontRole } from '../../brand/types.ts';
import { brand as rebrand } from '../../tests/fixtures/brands/rebrand.ts';
import { brand as reference } from '../../tests/fixtures/brands/reference.ts';
import { checkFonts, declaredFamilies, fontsModuleCode, localFontsCss } from './fonts.ts';

const repo = path.resolve(import.meta.dirname, '../..');
const temp = mkdtempSync(path.join(tmpdir(), 'brand-fonts-'));
afterAll(() => {
  rmSync(temp, { recursive: true, force: true });
});

/** A project root whose node_modules holds Fontsource-shaped packages (CSS entry declaring one family). */
const project = path.join(temp, 'project');
function fakeFontPackage(name: string, family: string, entries: readonly string[] = ['index.css']): void {
  const dir = path.join(project, 'node_modules', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0' }));
  for (const entry of entries) {
    writeFileSync(
      path.join(dir, entry),
      `@font-face {\n  font-family: '${family}';\n  src: url(./files/face.woff2) format('woff2');\n}\n`,
    );
  }
}
mkdirSync(project, { recursive: true });
writeFileSync(path.join(project, 'package.json'), '{"name":"project"}');
fakeFontPackage('@fixture/sans', 'Fixture Sans Variable');
fakeFontPackage('@fixture/mono', 'Fixture Mono Variable');
fakeFontPackage('@fixture/serif', 'Fixture Serif Variable', ['opsz.css', 'opsz-italic.css']);

const LOCAL_ID = 'virtual:brand-fonts-local.css';
const withSans = (sans: FontRole, base: BrandConfig = reference): BrandConfig => ({
  ...base,
  typography: { ...base.typography, fonts: { ...base.typography.fonts, sans } },
});
const fontsourceSans: FontRole = {
  family: 'Fixture Sans Variable',
  fallback: ['sans-serif'],
  source: { kind: 'fontsource', package: '@fixture/sans', entry: 'index.css' },
};
const fontsourceBrand: BrandConfig = {
  ...withSans(fontsourceSans),
  typography: {
    ...reference.typography,
    fonts: {
      sans: fontsourceSans,
      mono: {
        family: 'Fixture Mono Variable',
        fallback: ['monospace'],
        source: { kind: 'fontsource', package: '@fixture/mono', entry: 'index.css' },
      },
      display: {
        family: 'Fixture Serif Variable',
        fallback: ['serif'],
        source: { kind: 'fontsource', package: '@fixture/serif', entry: ['opsz.css', 'opsz-italic.css'] },
      },
    },
  },
};
const localSans = withSans({
  family: 'Fixture Sans',
  fallback: ['sans-serif'],
  source: {
    kind: 'local',
    files: [
      { file: 'fixture-sans.woff2', weight: '100 900', style: 'normal' },
      { file: 'italic/fixture-sans-italic.ttf', weight: '400', style: 'italic' },
    ],
  },
});

describe('virtual:brand-fonts', () => {
  it('imports each Fontsource entry once, in role order (sans, mono, display) and entry order', () => {
    expect(
      fontsModuleCode(fontsourceBrand, LOCAL_ID)
        .split('\n')
        .filter((line) => line.startsWith('import')),
    ).toEqual([
      'import "@fixture/sans/index.css";',
      'import "@fixture/mono/index.css";',
      'import "@fixture/serif/opsz.css";',
      'import "@fixture/serif/opsz-italic.css";',
    ]);
    const shared = withSans(fontsourceBrand.typography.fonts.mono, fontsourceBrand);
    expect(fontsModuleCode(shared, LOCAL_ID).match(/^import /gm)).toHaveLength(3);
  });

  it('imports nothing for system fonts', () => {
    expect(fontsModuleCode(rebrand, LOCAL_ID)).not.toMatch(/^import /m);
    expect(fontsModuleCode(rebrand, LOCAL_ID)).toContain('export {};');
  });

  it('imports the generated stylesheet for local fonts', () => {
    expect(fontsModuleCode(localSans, LOCAL_ID)).toContain(`import "${LOCAL_ID}";`);
  });

  it('generates @font-face rules for local files', () => {
    const css = localFontsCss(localSans, (file) => `/fonts/${file}`);
    expect(css).toContain(
      "@font-face {\n  font-family: 'Fixture Sans';\n  src: url(\"/fonts/fixture-sans.woff2\") format('woff2');\n  font-weight: 100 900;\n  font-style: normal;\n  font-display: swap;\n}",
    );
    expect(css).toContain(`src: url("/fonts/italic/fixture-sans-italic.ttf") format('truetype');`);
    expect(localFontsCss(reference, (file) => file)).not.toContain('@font-face');
  });
});

describe('checkFonts', () => {
  it('accepts the active brand: its declared families match their sources', () => {
    const brandFile = path.resolve(process.env['BRAND_FILE'] ?? path.join(repo, 'brand/brand.config.ts'));
    expect(checkFonts(activeBrand, repo, path.join(path.dirname(brandFile), 'assets/fonts'))).toEqual([]);
  });

  it('parses the family out of every installed Fontsource package', () => {
    // Guards the CSS shape checkFonts relies on, whichever packages the brand currently uses.
    const manifest = JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    const packages = Object.keys(manifest.dependencies ?? {}).filter((name) => name.startsWith('@fontsource'));
    const require = createRequire(path.join(repo, 'package.json'));
    for (const name of packages) {
      const families = [...declaredFamilies(require.resolve(`${name}/index.css`))];
      expect(families, name).toHaveLength(1);
      expect(families[0], name).toMatch(/^\S.*\S$/);
    }
  });

  it('accepts Fontsource roles whose family matches the package CSS', () => {
    expect(checkFonts(fontsourceBrand, project, temp)).toEqual([]);
  });

  it('accepts system fonts without touching the file system', () => {
    expect(checkFonts(rebrand, '/nonexistent', '/nonexistent')).toEqual([]);
  });

  it('reports a family that does not match the package CSS, naming the declared one', () => {
    const wrong = withSans({ ...fontsourceSans, family: 'Fixture Sans' });
    expect(checkFonts(wrong, project, temp)).toEqual([
      'typography.fonts.sans.family is "Fixture Sans" but @fixture/sans/index.css declares "Fixture Sans Variable"; set family to the exact declared name',
    ]);
  });

  it('checks every entry of a multi-entry source', () => {
    const display = fontsourceBrand.typography.fonts.display;
    const partly: BrandConfig = {
      ...fontsourceBrand,
      typography: {
        ...fontsourceBrand.typography,
        fonts: {
          ...fontsourceBrand.typography.fonts,
          display: {
            ...display,
            source: { kind: 'fontsource', package: '@fixture/serif', entry: ['opsz.css', 'x.css'] },
          },
        },
      },
    };
    expect(checkFonts(partly, project, temp)).toEqual([
      expect.stringMatching(/^typography\.fonts\.display\.source: cannot resolve "@fixture\/serif\/x\.css"/),
    ]);
  });

  it('reports a package that is not installed', () => {
    const missing = withSans({
      ...fontsourceSans,
      source: { kind: 'fontsource', package: '@fixture/not-installed', entry: 'index.css' },
    });
    expect(checkFonts(missing, project, temp)[0]).toMatch(/cannot resolve "@fixture\/not-installed\/index\.css"/);
  });

  it('reports missing local font files and accepts present ones', () => {
    const fontsDir = path.join(temp, 'fonts');
    expect(checkFonts(localSans, repo, fontsDir)).toHaveLength(2);
    mkdirSync(path.join(fontsDir, 'italic'), { recursive: true });
    writeFileSync(path.join(fontsDir, 'fixture-sans.woff2'), 'x');
    writeFileSync(path.join(fontsDir, 'italic/fixture-sans-italic.ttf'), 'x');
    expect(checkFonts(localSans, repo, fontsDir)).toEqual([]);
  });

  it('follows relative @imports when collecting declared families', () => {
    writeFileSync(path.join(temp, 'faces.css'), '@font-face { font-family: "Nested Face"; src: url(x.woff2); }\n');
    writeFileSync(
      path.join(temp, 'entry.css'),
      "@import './faces.css';\n@font-face { font-family: Top; src: url(y.woff2) }\n",
    );
    expect(declaredFamilies(path.join(temp, 'entry.css'))).toEqual(new Set(['Top', 'Nested Face']));
  });
});
