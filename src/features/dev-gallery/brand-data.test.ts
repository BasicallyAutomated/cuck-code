import { brand } from '#brand';
import { describe, expect, it } from 'vitest';
import type { BrandConfig } from '../../../brand/types.ts';
import { contrastReport } from '../../../tools/vite-plugin-brand/contrast.ts';
import { COLOR_ROLES } from '../../../tools/vite-plugin-brand/roles.ts';
import { tokenNames } from '../../../tools/vite-plugin-brand/tokens.ts';
import {
  CHART_SERIES,
  chartToken,
  COLOR_GROUPS,
  COLOR_SECTIONS,
  colorToken,
  colorValues,
  contrastIndex,
  roleUsage,
  spaceSteps,
  SYNTAX_SCOPES,
  syntaxToken,
} from './brand-data.ts';

const active = brand as BrandConfig;

describe('Brand sections data', () => {
  it('shows every colour role exactly once (a new role must join a group)', () => {
    const shown = COLOR_GROUPS.flatMap((group) => group.roles);
    expect([...shown].sort()).toEqual([...COLOR_ROLES].sort());
  });

  it('puts every colour group in exactly one section', () => {
    const shown = Object.values(COLOR_SECTIONS).flat();
    expect([...shown].sort()).toEqual(COLOR_GROUPS.map((group) => group.id).sort());
  });

  it('names only tokens the generated stylesheet declares', () => {
    const declared = new Set(tokenNames(active));
    const names = [
      ...COLOR_ROLES.map(colorToken),
      ...CHART_SERIES.map(chartToken),
      ...SYNTAX_SCOPES.map(syntaxToken),
      ...spaceSteps(active).map((step) => `--space-${step.replace('.', '_')}`),
    ];
    expect(names.filter((name) => !declared.has(name))).toEqual([]);
  });

  it('lists the space steps in scale order', () => {
    const steps = spaceSteps(active).map(Number);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it('writes a colour as the stylesheet does (hex), then as oklch; transparent alone', () => {
    const [hex, oklch] = colorValues(active.color.accent.light);
    expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    expect(oklch).toMatch(/^oklch\(/);
    expect(colorValues('transparent')).toEqual(['transparent']);
  });

  it("indexes every brand:check pair under its ink and its background, with brand:check's own figures", () => {
    const rows = contrastReport(active);
    const index = contrastIndex(active);
    for (const row of rows) {
      const bgBase = row.bg.split(':')[0] ?? row.bg;
      for (const ref of [row.fg, bgBase]) {
        const item = index
          .pairsFor(ref as Parameters<typeof index.pairsFor>[0], row.scheme)
          .find((entry) => entry.fg === row.fg && entry.bg === row.bg);
        expect(item?.ratio).toBe(row.ratio);
        expect(item?.min).toBe(row.min);
      }
    }
    // The thread (`motif`) is an indicator under brand B (3:1, brand/brand.schema.test.ts): its pairs are exactly
    // brand:check's, none invented and none dropped.
    const motif = (list: readonly { readonly bg: string }[]): string[] => list.map((entry) => entry.bg).sort();
    expect(motif(index.pairsFor('motif', 'light'))).toEqual(
      motif(rows.filter((row) => row.fg === 'motif' && row.scheme === 'light')),
    );
  });

  it("gives each role the bible's note without Markdown code marks", () => {
    expect(roleUsage('accentFg')).not.toContain('`');
    expect(roleUsage('accentFg').length).toBeGreaterThan(0);
  });
});
