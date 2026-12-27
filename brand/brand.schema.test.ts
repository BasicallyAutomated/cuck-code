// The active brand (honours BRAND_FILE through vite.config's alias): only brand-independent assertions.
import { brand } from '#brand';
import { describe, expect, it } from 'vitest';
import { brand as lowContrast } from '../tests/fixtures/brands/low-contrast.ts';
import { brand as rebrand } from '../tests/fixtures/brands/rebrand.ts';
import { brand as reference } from '../tests/fixtures/brands/reference.ts';
import {
  CONTRAST_PAIRS,
  contrastReport,
  identifierProblems,
  INTERACTION_STATE_LEVEL,
  slugProblems,
  tintWarnings,
  validateBrand,
  type ContrastRow,
} from './brand.schema.ts';
import { contrastRatio, mustParseColor } from '../tools/vite-plugin-brand/color.ts';
import { DERIVED_SHADE_ROLES } from '../tools/vite-plugin-brand/roles.ts';
import { generateTokensCss } from '../tools/vite-plugin-brand/tokens.ts';
import { appFolderOf, cliNamesOf, projectFolderOf, slugOf, wordmarkEyeOOf, wordmarkShowsEye } from './derive.ts';
import { CHART_SERIES } from './chart-series.ts';
import { SYNTAX_SCOPES } from './syntax-scopes.ts';
import type { BrandConfig } from './types.ts';

/** Deeply writable view of the brand, so a test can edit one value of a clone. */
type Draft<T> = { -readonly [K in keyof T]: Draft<T[K]> };

/**
 * A deep clone of the frozen reference brand with `edit` applied (Reflect where a test must break the static
 * type). Never the editable brand file, so rebranding cannot change what these tests expect.
 */
function variant(edit: (draft: Draft<BrandConfig>) => void): BrandConfig {
  const draft = structuredClone<BrandConfig>(reference) as Draft<BrandConfig>;
  edit(draft);
  return draft;
}

const errorsOf = (config: BrandConfig): readonly string[] => validateBrand(config).errors;

describe('validateBrand', () => {
  it('accepts the active brand with zero errors', () => {
    // Warnings (a long name, interaction-state contrast) are legitimate in a valid brand, so they are not pinned.
    expect(validateBrand(brand).errors).toEqual([]);
  });

  it.each([
    ['reference', reference],
    ['rebrand (different identity, palette, system fonts)', rebrand],
  ])('accepts the %s fixture with zero errors and zero warnings', (_, fixture) => {
    expect(validateBrand(fixture)).toEqual({ errors: [], warnings: [] });
  });

  it('fails the low-contrast fixture on every rule family it breaks, in both schemes', () => {
    const errors = errorsOf(lowContrast);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every((error) => error.startsWith('contrast ('))).toBe(true);
    for (const expected of [
      /^contrast \(light\): fgSubtle #bdb8c9 on bg #fbfaff is 1\.86:1, needs ≥ 4\.5:1 \(text\)$/,
      /^contrast \(dark\): fgSubtle .* \(text\)$/,
      /^contrast \(light\): accentFg .* on accent .* \(text-on-fill\)$/,
      /^contrast \(light\): focusRing .* on codeBg .* needs ≥ 3:1 \(indicator\)$/,
      /^contrast \(dark\): syntax\.comment .* on codeBg .* \(syntax\)$/,
    ]) {
      expect(
        errors.some((error) => expected.test(error)),
        String(expected),
      ).toBe(true);
    }
  });

  it('never throws, even on garbage', () => {
    expect(errorsOf({} as BrandConfig).length).toBeGreaterThan(0);
    expect(errorsOf(null as unknown as BrandConfig)).toEqual(['(root): Invalid input: expected object, received null']);
  });

  it('rejects unknown keys (typos must not be silently ignored)', () => {
    expect(errorsOf(variant((b) => Reflect.set(b, 'colour', {})))).toEqual(['(root): Unrecognized key: "colour"']);
    expect(errorsOf(variant((b) => Reflect.set(b.color, 'accnet', b.color.accent)))).toContain(
      'color: Unrecognized key: "accnet"',
    );
  });

  it('requires a color for every syntax scope', () => {
    const missing = SYNTAX_SCOPES[3];
    expect(errorsOf(variant((b) => Reflect.deleteProperty(b.color.syntax, missing)))).toContain(
      `color.syntax.${missing}: must be a { light, dark } pair or a color role name`,
    );
  });

  it("accepts a role name as a syntax scope's or chart slot's color (an echo), and rejects an unknown one", () => {
    expect(
      errorsOf(
        variant((b) => {
          b.color.syntax.keyword = 'accent';
          b.color.chart['1'] = 'accent';
        }),
      ),
    ).toEqual([]);
    expect(errorsOf(variant((b) => Reflect.set(b.color.chart, '1', 'acent')))).toContain(
      `color.chart.1: "acent" is not a color role (name one, e.g. 'accent', or give a { light, dark } pair)`,
    );
  });

  it("warns when accentSubtle is left on the old accent's hue, in each scheme", () => {
    expect(tintWarnings(reference)).toEqual([]);
    // A green accent over the reference's own tint (another hue): both schemes are flagged, as warnings only.
    const stale = variant((b) => {
      b.color.accent = { light: '#1f6b45', dark: '#8fd6ae' };
    });
    const warnings = tintWarnings(stale);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatch(
      /^color\.accentSubtle\.light #[0-9a-f]{6} is \d+° of hue away from color\.accent\.light /,
    );
    expect(validateBrand(stale).warnings).toEqual(expect.arrayContaining(warnings));
    // Retinted to the new hue: quiet.
    const retinted = variant((b) => {
      b.color.accent = { light: '#1f6b45', dark: '#8fd6ae' };
      b.color.accentSubtle = { light: '#d9efe2', dark: '#1d3328' };
    });
    expect(tintWarnings(retinted)).toEqual([]);
  });

  it('checks an echo against its own contrast rule with the role it names', () => {
    // A light accent passes as accent (its own rules are not tested here) but fails as a chart mark on surfaces.
    const echo = variant((b) => {
      b.color.chart['1'] = 'accentSubtle';
    });
    expect(errorsOf(echo).some((error) => /^contrast \(light\): chart\.1 #[0-9a-f]{6} on /.test(error))).toBe(true);
  });

  it.each([
    ['red', /unsupported color "red"/],
    ['#12345', /invalid hex color/],
    ['rgb(0 0 0) ; x', /unsupported color/],
    ['lab(50% 40 59)', /unsupported color function "lab\(\)"/],
  ])('rejects the color %j', (value, message) => {
    const errors = errorsOf(variant((b) => (b.color.accent.light = value)));
    expect(errors.some((error) => error.startsWith('color.accent.light: ') && message.test(error))).toBe(true);
  });

  it('accepts transparent and rgb() with alpha, and composites non-opaque colors for contrast', () => {
    expect(errorsOf(variant((b) => (b.color.overlay = { light: 'rgb(0 0 0 / 50%)', dark: 'transparent' })))).toEqual(
      [],
    );
    // 50% black over the reference page (#fbfaff) paints #7e7d80, below the 4.5 text bar.
    const translucent = variant((b) => (b.color.fgSubtle.light = 'rgba(0, 0, 0, 0.5)'));
    expect(errorsOf(translucent)).toContain(
      'contrast (light): fgSubtle #7e7d80 on bg #fbfaff is 3.95:1, needs ≥ 4.5:1 (text)',
    );
  });

  it('requires an opaque app background', () => {
    expect(errorsOf(variant((b) => (b.color.bg.dark = 'rgb(0 0 0 / 0.5)')))).toContain(
      'color.bg.dark: must be fully opaque',
    );
  });

  it('warns (but passes) on oklch colors outside sRGB', () => {
    const wide = variant((b) => (b.color.selection.light = 'oklch(0.9 0.3 145)'));
    const result = validateBrand(wide);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      expect.stringMatching(/^color\.selection\.light: oklch\(0\.9 0\.3 145\) is outside the sRGB gamut/),
    ]);
  });

  it('validates the remaining value grammars', () => {
    const errors = errorsOf(
      variant((b) => {
        b.space['4'] = '1 rem';
        b.motion.duration.fast = 'fast';
        b.motion.easing.exit = 'cubic-bezier(2, 0, 1, 1)';
        b.shadow.sm.light = '0 1px rgb(0 0 0) red';
        b.typography.fonts.sans.family = "Inter'; }";
        b.breakpoints = { medium: 1024, expanded: 600 };
        b.assets = { iconSvg: '../secret.svg' };
        b.app.homepage = 'javascript:alert(1)';
        b.app.category = 'Chat';
        b.app.locale = 'not a locale';
        b.zIndex.toast = 1.5;
      }),
    );
    for (const where of [
      'space.4',
      'motion.duration.fast',
      'motion.easing.exit',
      'shadow.sm.light',
      'typography.fonts.sans.family',
      'breakpoints.expanded',
      'assets.iconSvg',
      'app.homepage',
      'app.category',
      'app.locale',
      'zIndex.toast',
    ]) {
      expect(
        errors.some((error) => error.startsWith(`${where}: `)),
        where,
      ).toBe(true);
    }
  });

  it('keeps asset paths inside the brand assets directory', () => {
    const fontPath = (file: string) =>
      errorsOf(
        variant((b) => {
          b.typography.fonts.sans.source = {
            kind: 'local',
            files: [{ file, weight: '400', style: 'normal' }],
          };
        }),
      ).filter((error) => error.startsWith('typography.fonts.sans.source.files.0.file: '));
    expect(fontPath('../../secret.woff2')).toHaveLength(1);
    expect(fontPath('faces/../../secret.woff2')).toHaveLength(1);
    expect(fontPath('/etc/font.woff2')).toHaveLength(1);
    expect(fontPath('faces/inter.v4.woff2')).toEqual([]);
    expect(errorsOf(variant((b) => (b.assets = { logoSvg: 'art/../../x.svg' })))[0]).toMatch(/^assets\.logoSvg: /);
    expect(errorsOf(variant((b) => (b.assets = { logoSvg: 'art/logo.v2.svg' })))).toEqual([]);
    expect(errorsOf(variant((b) => (b.assets = { logoDarkSvg: '../logo-dark.svg' })))[0]).toMatch(
      /^assets\.logoDarkSvg: /,
    );
    expect(errorsOf(variant((b) => (b.assets = { logoSvg: 'logo.svg', logoDarkSvg: 'art/logo-dark.svg' })))).toEqual(
      [],
    );
  });

  it('rejects names with non-printable or path-illegal characters and warns above 15 characters', () => {
    expect(errorsOf(variant((b) => (b.app.name = 'Notes/Hub')))).toContain(
      'app.name: must not contain / \\ : * ? " < > |',
    );
    const printable =
      'app.name: must contain only printable characters (no control, bidi, zero-width, private-use, unassigned or lone surrogate code points)';
    for (const name of [
      'Notes\u202eHub', // bidi override (Trojan Source)
      'Notes\u200bHub', // zero-width space
      'Notes\ud800Hub', // lone surrogate: JSON.stringify keeps it as \ud800, which serde_json rejects
      'Notes\ue000Hub', // private use
      'Notes\u{50000}Hub', // unassigned
      'Notes\u0007Hub', // control
    ]) {
      expect(errorsOf(variant((b) => (b.app.name = name))), JSON.stringify(name)).toContain(printable);
    }
    expect(errorsOf(variant((b) => (b.app.publisher = 'Works\ud800')))).toContain(
      printable.replace('app.name', 'app.publisher'),
    );
    expect(errorsOf(variant((b) => (b.app.name = 'Café Notes 🗒️')))).not.toContain(printable);
    const long = validateBrand(variant((b) => (b.app.name = 'Conversation Studio')));
    expect(long.errors).toEqual([]);
    expect(long.warnings).toEqual([expect.stringContaining('longer than 15 characters')]);
  });

  it('rejects a name ending in "." (the install directory and .desktop file would lose it on Windows)', () => {
    expect(errorsOf(variant((b) => (b.app.name = 'Notes.')))).toContain(
      'app.name: must not end with "." (Windows drops it from file and directory names)',
    );
    expect(errorsOf(variant((b) => (b.app.name = 'Notes 2.0')))).toEqual([]);
  });

  it('requires a UUID upgrade code (not the nil UUID)', () => {
    expect(errorsOf(variant((b) => (b.app.windows.upgradeCode = 'not-a-uuid')))[0]).toMatch(
      /^app\.windows\.upgradeCode: must be a UUID/,
    );
    expect(errorsOf(variant((b) => (b.app.windows.upgradeCode = '00000000-0000-0000-0000-000000000000')))).toEqual([
      'app.windows.upgradeCode: must not be the nil UUID',
    ]);
  });
});

describe('CLI names (app.cli)', () => {
  it('defaults both names to the slug, and takes a scoped package and a short command', () => {
    expect(cliNamesOf({ name: 'Fixture Relay' })).toEqual({ command: 'fixture-relay', package: 'fixture-relay' });
    const named = { command: 'relay', package: '@fixture/cli' };
    expect(cliNamesOf({ name: 'Fixture Relay', cli: named })).toEqual(named);
    expect(errorsOf(variant((b) => (b.app.cli = named)))).toEqual([]);
  });

  it('rejects a command or package npm and shells would refuse', () => {
    expect(errorsOf(variant((b) => (b.app.cli = { command: 'Relay', package: 'relay' })))[0]).toMatch(
      /^app\.cli\.command: must be a lowercase command name/,
    );
    expect(errorsOf(variant((b) => (b.app.cli = { command: 'relay', package: '@Fixture/CLI' })))[0]).toMatch(
      /^app\.cli\.package: must be an npm package name/,
    );
  });
});

describe('the wordmark (wordmark.eyeO: where the mark stands in for the O)', () => {
  it('defaults to large appearances only, and takes each of the three choices', () => {
    expect(wordmarkEyeOOf({})).toBe('large');
    expect([wordmarkShowsEye({}, 'large'), wordmarkShowsEye({}, 'small')]).toEqual([true, false]);
    for (const eyeO of ['large', 'always', 'never'] as const) {
      expect(errorsOf(variant((b) => (b.wordmark = { eyeO })))).toEqual([]);
    }
    expect(errorsOf(variant((b) => (b.wordmark = {})))).toEqual([]);
    const always = { wordmark: { eyeO: 'always' } } as const;
    const never = { wordmark: { eyeO: 'never' } } as const;
    expect([wordmarkShowsEye(always, 'large'), wordmarkShowsEye(always, 'small')]).toEqual([true, true]);
    expect([wordmarkShowsEye(never, 'large'), wordmarkShowsEye(never, 'small')]).toEqual([false, false]);
  });

  it('rejects an unknown choice and an unknown key', () => {
    expect(errorsOf(variant((b) => Reflect.set(b, 'wordmark', { eyeO: 'sometimes' })))[0]).toMatch(/^wordmark\.eyeO: /);
    expect(errorsOf(variant((b) => Reflect.set(b, 'wordmark', { eye: 'large' })))[0]).toMatch(/^wordmark: /);
  });
});

describe("the app's project folder (appFolderOf)", () => {
  it('is a dot and the name in lower case without separators, for any brand', () => {
    expect(appFolderOf('Fixture Relay')).toBe('.fixturerelay');
    expect(appFolderOf('Orbit')).toBe('.orbit');
    for (const each of [brand, rebrand, reference]) {
      expect(appFolderOf(each.app.name)).toBe(`.${slugOf(each.app.name).replaceAll('-', '')}`);
    }
  });
});

describe('the project data folder (projectFolderOf: plans, knowledge, lane trees, sync bundles)', () => {
  it('is a dot and the CLI command, unless the brand names one', () => {
    expect(projectFolderOf({ name: 'Fixture Relay' })).toBe('.fixture-relay');
    expect(projectFolderOf({ name: 'Fixture Relay', cli: { command: 'relay', package: 'relay' } })).toBe('.relay');
    const own = { command: 'relay', package: 'relay', projectFolder: '.relaydata' };
    expect(projectFolderOf({ name: 'Fixture Relay', cli: own })).toBe('.relaydata');
    expect(errorsOf(variant((b) => (b.app.cli = own)))).toEqual([]);
    expect(
      errorsOf(variant((b) => (b.app.cli = { command: 'relay', package: 'relay', projectFolder: '../up' })))[0],
    ).toMatch(/^app\.cli\.projectFolder: must be one dot-folder name/);
  });

  it("keeps the default brand's existing projects working: its folder is the one projects already hold", () => {
    // One folder per project (L.14): the project data folder is the app folder.
    expect(projectFolderOf(brand.app)).toBe(appFolderOf(brand.app.name));
    for (const each of [rebrand, reference]) expect(projectFolderOf(each.app)).toBe(`.${cliNamesOf(each.app).command}`);
  });
});

describe('identifier rules', () => {
  it.each(['com.example.notes', 'org.fixture.relay', 'io.github.someone.chat2'])('accepts %s', (identifier) => {
    expect(identifierProblems(identifier)).toEqual([]);
  });

  it.each([
    ['com.example', /at least 3 dot-separated segments/],
    ['Com.Example.Chat', /segment "Com" must start with a lowercase letter/],
    ['com.example.my-chat', /segment "my-chat"/],
    ['com.example.my_chat', /segment "my_chat"/],
    ['com.1example.chat', /segment "1example"/],
    ['com.example.new', /segment "new" is a Java keyword/],
    ['com.example..chat', /segment ""/],
    ['com.example.chat.app', /must not end with "\.app"/],
  ])('rejects %s', (identifier, message) => {
    const problems = identifierProblems(identifier);
    expect(
      problems.some((problem) => message.test(problem)),
      problems.join('\n'),
    ).toBe(true);
    expect(errorsOf(variant((b) => (b.app.identifier = identifier)))).toEqual(expect.arrayContaining(problems));
  });
});

describe('slug rules (derived from app.name)', () => {
  it.each([
    ['NotesHub', 'notes-hub'],
    ['Fixture Relay', 'fixture-relay'],
    ['HTTPServer Pro', 'http-server-pro'],
  ])('accepts %s → %s', (name, slug) => {
    expect(slugOf(name)).toBe(slug);
    expect(slugProblems(name)).toEqual([]);
  });

  it.each([
    ['Café', /slug "café"/],
    ['X', /slug "x"/],
    ['!!!', /slug ""/],
    ['A Remarkably Long Product Name For Chatting', /slug "a-remarkably-long-product-name-for-chatting"/],
    ['CON', /slug "con" .* reserved Windows device name/],
    ['Com1', /slug "com1" .* reserved Windows device name/],
  ])('rejects %s', (name, message) => {
    const problems = slugProblems(name);
    expect(
      problems.some((problem) => message.test(problem)),
      problems.join('\n'),
    ).toBe(true);
    expect(errorsOf(variant((b) => (b.app.name = name)))).toEqual(expect.arrayContaining(problems));
  });
});

describe('contrast policy', () => {
  const has = (fg: string, bg: string, min: number, level = 'error'): boolean =>
    CONTRAST_PAIRS.some((pair) => pair.fg === fg && pair.bg === bg && pair.min === min && pair.level === level);
  // …plus each chart series on three surfaces, the regular inks on the four tinted fills, and three tone icons on theirs.
  const baseCount = 18 + 20 + 4 + 21 + 1 + SYNTAX_SCOPES.length + CHART_SERIES.length * 3 + 12 + 3;

  it('declares the required base pairs as errors', () => {
    for (const fg of ['fg', 'fgMuted', 'fgSubtle']) {
      for (const bg of ['bg', 'surface', 'surfaceRaised', 'surfaceSunken', 'messageAssistant', 'messageUser']) {
        expect(has(fg, bg, 4.5), `${fg} on ${bg}`).toBe(true);
      }
    }
    for (const fg of ['danger', 'success', 'warning', 'accent']) {
      for (const bg of ['bg', 'surface', 'surfaceRaised', 'surfaceSunken', 'messageAssistant']) {
        expect(has(fg, bg, 4.5), `${fg} on ${bg}`).toBe(true);
      }
    }
    for (const [fg, bg] of [
      ['accentFg', 'accent'],
      ['dangerFg', 'danger'],
      ['messageUserFg', 'messageUser'],
      ['codeFg', 'codeBg'],
    ] as const) {
      expect(has(fg, bg, 4.5), `${fg} on ${bg}`).toBe(true);
    }
    // The thread (`motif`) is an indicator: a user must see the glyphs' accent detail and the mark's iris.
    for (const fg of ['focusRing', 'borderStrong', 'motif']) {
      for (const bg of [
        'bg',
        'surface',
        'surfaceRaised',
        'surfaceSunken',
        'messageAssistant',
        'messageUser',
        'codeBg',
      ]) {
        expect(has(fg, bg, 3), `${fg} on ${bg}`).toBe(true);
      }
    }
    expect(has('accent', 'accentSubtle', 3)).toBe(true);
    for (const scope of SYNTAX_SCOPES) expect(has(`syntax.${scope}`, 'codeBg', 4.5), scope).toBe(true);
    for (const slot of CHART_SERIES) {
      for (const bg of ['surfaceRaised', 'surface', 'bg'])
        expect(has(`chart.${slot}`, bg, 3), `chart.${slot} on ${bg}`).toBe(true);
    }
    for (const bg of ['accentSubtle', 'successSubtle', 'warningSubtle', 'dangerSubtle']) {
      for (const fg of ['fg', 'fgMuted', 'fgSubtle']) expect(has(fg, bg, 4.5), `${fg} on ${bg}`).toBe(true);
    }
    for (const tone of ['success', 'warning', 'danger']) expect(has(tone, `${tone}Subtle`, 3), tone).toBe(true);
    expect(CONTRAST_PAIRS.filter((pair) => !pair.bg.includes(':'))).toHaveLength(baseCount);
  });

  it('repeats every pair on the hover and active shades of its background', () => {
    const base = CONTRAST_PAIRS.filter((pair) => !pair.bg.includes(':'));
    const onShadedBg = base.filter((pair) => (DERIVED_SHADE_ROLES as readonly string[]).includes(pair.bg));
    // Text, status text and indicators on the shaded surfaces; labels on pressed accent/danger fills; chart series
    // on the raised and plain surfaces.
    expect(onShadedBg).toHaveLength(12 + 12 + 3 + 12 + 12);
    for (const pair of onShadedBg) {
      for (const state of ['hover', 'active']) {
        expect(
          has(pair.fg, `${pair.bg}:${state}`, pair.min, INTERACTION_STATE_LEVEL),
          `${pair.fg} on ${pair.bg}:${state}`,
        ).toBe(true);
      }
    }
    expect(has('accentFg', 'accent:active', 4.5, INTERACTION_STATE_LEVEL)).toBe(true);
    expect(has('borderStrong', 'messageUser:hover', 3, INTERACTION_STATE_LEVEL)).toBe(true);
    expect(CONTRAST_PAIRS).toHaveLength(baseCount + onShadedBg.length * 2);
  });

  it('reports every pair for both schemes with WCAG ratios', () => {
    const rows = contrastReport(reference);
    expect(rows).toHaveLength(CONTRAST_PAIRS.length * 2);
    expect(rows.filter((row) => row.scheme === 'light')).toHaveLength(CONTRAST_PAIRS.length);
    expect(rows.every((row) => row.pass)).toBe(true);
    const bodyText = rows.find((row) => row.scheme === 'dark' && row.fg === 'fg' && row.bg === 'bg');
    expect(bodyText).toMatchObject({ fgHex: '#efecf6', bgHex: '#13111a', min: 4.5, rule: 'text', pass: true });
    expect(bodyText?.ratio).toBeCloseTo(contrastRatio(mustParseColor('#efecf6'), mustParseColor('#13111a')), 10);
    expect(bodyText?.ratio).toBeGreaterThan(15);
  });

  it('checks the interaction shades the token generator actually emits', () => {
    const css = generateTokensCss(reference);
    for (const role of DERIVED_SHADE_ROLES) {
      for (const state of ['hover', 'active'] as const) {
        const token = new RegExp(
          `--color-${role.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}-${state}: light-dark\\((#[0-9a-f]{6}), (#[0-9a-f]{6})\\);`,
        );
        const [, light, dark] = token.exec(css) ?? [];
        const row = (scheme: 'light' | 'dark'): ContrastRow | undefined =>
          contrastReport(reference).find((r) => r.scheme === scheme && r.bg === `${role}:${state}`);
        expect(row('light')?.bgHex, `${role}:${state} light`).toBe(light);
        expect(row('dark')?.bgHex, `${role}:${state} dark`).toBe(dark);
      }
    }
  });

  it('fails the brand on interaction-state misses (policy: INTERACTION_STATE_LEVEL = error)', () => {
    // A heavy pressed mix darkens every light surface past what the subtle text and borders can carry.
    const heavy = variant((b) => (b.derive.activeMix = 45));
    const misses = contrastReport(heavy).filter((row) => !row.pass);
    expect(INTERACTION_STATE_LEVEL).toBe('error');
    expect(misses.length).toBeGreaterThan(1);
    expect(misses.every((row) => row.bg.endsWith(':active') && row.level === 'error')).toBe(true);
    const result = validateBrand(heavy);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors.join('\n')).toMatch(/:active/);
  });
});
