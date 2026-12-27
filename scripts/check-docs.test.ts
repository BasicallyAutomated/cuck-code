import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkComponentCoverage,
  UI_INDEXES,
  checkedFiles,
  checkMarkdown,
  checkWorkbenchModules,
  exportedNames,
  pathPrefix,
  spanIdentifier,
  tableIdentifiers,
  uiValueExports,
  type DocContext,
} from './check-docs.ts';
import { REPO_ROOT } from './lib/paths.ts';
import { replaceRegions } from './docs-gen.ts';

const CTX: DocContext = {
  tokens: new Set(['--color-accent', '--color-chart-1', '--space-4', '--radius-panel']),
  scripts: new Set(['check:docs', 'test']),
  exports: new Set(['Button', 'StateView', 'useAnnounce', 'SETTINGS_PARAM']),
  eslintRules: new Set(['local/no-literal-ui-text']),
  stylelintRules: new Set(['local/known-token']),
  exists: (repoPath) =>
    ['packages/ui/src', 'packages/ui/src/index.ts', 'src/features', 'docs/design-bible/01-principles.md'].includes(
      repoPath,
    ),
};

const messages = (text: string): string[] =>
  checkMarkdown('docs/design-bible/00-README.md', text, CTX).map(
    (finding) => `${String(finding.line)}: ${finding.message}`,
  );

describe('checkMarkdown', () => {
  it('skips passages tagged for a feature that does not ship, and checks those of one that does', () => {
    const text = [
      'Example: `CalendarPage` <!-- feature: calendar -->',
      '<!-- feature: lab -->',
      'See `src/features/lab/LabPage.tsx`.',
      '<!-- /feature -->',
      'Example: `DashboardPage` <!-- feature: dashboard -->',
    ].join('\n');
    const ctx: DocContext = { ...CTX, features: new Set(['dashboard']) };
    expect(checkMarkdown('docs/x.md', text, ctx).map((finding) => finding.line)).toEqual([5]);
    expect(checkMarkdown('docs/x.md', '<!-- feature: lab -->\nopen', ctx)[0]?.message).toMatch(/never closed/);
  });

  it('accepts references that exist', () => {
    const text = [
      'Use `--color-accent` and `--space-4`; charts take `--color-chart-<n>`.',
      'See `packages/ui/src/index.ts`, `src/features/<id>/feature.ts`… wait: `packages/ui/src/` exists.',
      'Run `pnpm check:docs` or `pnpm test`; `pnpm exec playwright test` is a built-in; `node x.ts --check` is a flag.',
      'A bare family name is a flag too: `--space 4`, `--radius`.',
      'Render `<StateView state={state}>`, `Button`, `useAnnounce()` and `SETTINGS_PARAM`; press `Escape`. [review]',
      'Enforced by [lint: local/no-literal-ui-text] and [stylelint: local/known-token]. See [principles](01-principles.md).',
    ].join('\n');
    expect(messages(text)).toEqual([]);
  });

  it('a path a public checkout does not have by design is no mistake; a link to it, and any other path, is', () => {
    const text = 'See `docs/design/PLAN.md` and `docs/nope/PLAN.md`, [here](../design/PLAN.md).';
    const publicly = { ...CTX, leftOut: (repoPath: string) => repoPath.startsWith('docs/design/') };
    const found = checkMarkdown('docs/recipes/a.md', text, publicly).map((finding) => finding.message);
    expect(found).toEqual(['missing path docs/nope/PLAN.md', 'broken link ../design/PLAN.md']);
  });

  it('reports unknown tokens, paths, scripts, identifiers, rules and links with their line', () => {
    const text = [
      'Use `--color-brand` and `--space-*`.',
      'See `packages/ui/src/Nope.tsx`.',
      'Run `pnpm docs:nope`.',
      'Render `<FancyCard>`.',
      '[lint: local/made-up] [test: tests/missing.spec.ts] [link](02-missing.md)',
    ].join('\n');
    expect(messages(text)).toEqual([
      '1: unknown token --color-brand',
      '2: missing path packages/ui/src/Nope.tsx',
      '3: unknown script "pnpm docs:nope"',
      '4: "FancyCard" is not exported by any module',
      '5: [lint: local/made-up] names no configured rule',
      '5: missing path tests/missing.spec.ts',
      '5: broken link 02-missing.md',
    ]);
  });

  it('skips lines marked (planned) and fenced code blocks', () => {
    const text = [
      'Glyphs live in `packages/ui/src/Icon/glyphs/` (planned).',
      '```ts',
      "import { FancyCard } from 'packages/ui/src/Nope.tsx'; // `FancyCard`",
      '```',
    ].join('\n');
    expect(messages(text)).toEqual([]);
  });
});

describe('checkedFiles', () => {
  it('covers the bible, the recipes and the coding standards', () => {
    const files = checkedFiles().map((file) => path.relative(REPO_ROOT, file).split(path.sep).join('/'));
    expect(files).toContain('docs/design-bible/00-README.md');
    expect(files).toContain('docs/recipes/README.md');
    expect(files).toContain('docs/coding-standards.md');
  });
});

describe('helpers', () => {
  it('cuts paths at the first placeholder and drops anchors', () => {
    expect(pathPrefix('src/features/<id>/feature.ts')).toBe('src/features');
    expect(pathPrefix('src/copy/en/*.ts')).toBe('src/copy/en');
    expect(pathPrefix('docs/architecture.md#enforcement')).toBe('docs/architecture.md');
    // A build output exists only after its build: the folder holding it is what must exist.
    expect(pathPrefix('packages/cli/dist/cli.js')).toBe('packages/cli');
  });

  it('reads the identifier a span names', () => {
    expect(spanIdentifier('<Tile size="sm">')).toBe('Tile');
    expect(spanIdentifier('Dialog presentation="sheet"')).toBe('Dialog');
    expect(spanIdentifier('pluralForm()')).toBe('pluralForm');
    expect(spanIdentifier('data-layout')).toBeNull();
  });

  it('finds exported names in declarations and export lists', () => {
    const source = "export function A() {}\nexport const B = 1;\nexport { C, D as E, type F } from './x.ts';";
    expect(exportedNames(source)).toEqual(['A', 'B', 'C', 'E', 'F']);
  });
});

describe('component coverage', () => {
  const index = [
    "export * from './types.ts';",
    "export { Button } from './Button/Button.tsx';",
    "export { Table, TableBody as Body } from './Table/Table.tsx';",
    "export type { MentionQuery } from './Chat/mention.ts';",
    "export { weekOf, type IsoDate } from './lib/schedule.ts';",
  ].join('\n');

  it('lists the value exports of the UI index, not its types', () => {
    expect(uiValueExports(index)).toEqual(['Button', 'Table', 'Body', 'weekOf']);
  });

  it('reads the names in table rows only', () => {
    const chapter = [
      '`Table` in prose does not count.',
      '| A need | `<Button variant="primary">` | `weekOf()`, `Body` |',
    ];
    expect([...tableIdentifiers(chapter.join('\n'))]).toEqual(['Button', 'weekOf', 'Body']);
  });

  it('reports each export no table row names', () => {
    const chapter = '| Need | Use | Notes |\n| --- | --- | --- |\n| An action | `Button` | `weekOf()` `Body` |';
    const findings = checkComponentCoverage(index, chapter);
    expect(findings.map((finding) => finding.message)).toEqual([
      expect.stringMatching(
        /^"Table" is exported by packages\/ui\/src\/index\.ts but no "Need X → use Y" table row names it/,
      ),
    ]);
  });

  it('passes on the repository: every export of both kits has a row in 08-components.md', () => {
    const read = (file: string): string => readFileSync(path.join(REPO_ROOT, file), 'utf8');
    for (const index of UI_INDEXES) {
      expect(checkComponentCoverage(read(index), read('docs/design-bible/08-components.md'), index)).toEqual([]);
    }
  });
});

describe('workbench modules', () => {
  const config = (body: string): string => `export const WORKBENCH = {\n${body}\n} as const;\n`;

  it('needs a JSDoc and an owner that ships for every module', () => {
    const findings = checkWorkbenchModules(
      config(
        [
          '  /** Notes. @feature alpha */',
          "  notes: 'lab' as WorkbenchPlacement,",
          '  /** @feature alpha */',
          "  bare: 'lab' as WorkbenchPlacement,",
          '  /** No owner. */',
          "  orphan: 'lab' as WorkbenchPlacement,",
          '  /** Gone. @feature beta */',
          "  gone: 'lab' as WorkbenchPlacement,",
        ].join('\n'),
      ),
      new Set(['alpha']),
    );
    expect(findings.map((finding) => finding.message)).toEqual([
      "workbench module 'bare' has no JSDoc saying what it is",
      "workbench module 'orphan' names no owner (`@feature <id>` in its JSDoc)",
      "workbench module 'gone': @feature beta is not in config/features.ts",
    ]);
  });

  it('passes on the repository', async () => {
    const { FEATURES } = await import('../config/features.ts');
    const text = readFileSync(path.join(REPO_ROOT, 'config/workbench.ts'), 'utf8');
    expect(checkWorkbenchModules(text, new Set<string>(FEATURES))).toEqual([]);
  });
});

describe('replaceRegions', () => {
  it('rewrites region bodies and reports unknown or unclosed regions', () => {
    const text = ['# Doc', '<!-- GENERATED:a -->', 'old', '<!-- /GENERATED -->', '<!-- GENERATED:zz -->', 'kept'].join(
      '\n',
    );
    const result = replaceRegions(text, (name) => (name === 'a' ? 'new body' : undefined));
    expect(result.text).toBe(
      [
        '# Doc',
        '<!-- GENERATED:a -->',
        '',
        'new body',
        '',
        '<!-- /GENERATED -->',
        '<!-- GENERATED:zz -->',
        'kept',
      ].join('\n'),
    );
    expect(result.regions).toEqual(['a']);
    expect(result.errors).toEqual(['line 5: region "zz" is never closed with <!-- /GENERATED -->']);
  });
});
