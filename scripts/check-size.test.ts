import { describe, expect, it } from 'vitest';
import { SIZE_BUDGETS, type SizeBudgets } from '../config/budgets.ts';
import {
  baselineRow,
  compareBudgets,
  formatGrowth,
  formatReport,
  groupChunks,
  growthOver,
  importsInCode,
  loadsWith,
  suggestedBudgetLine,
  GROWTH_LIMIT,
  KB,
  type FileImports,
  type Manifest,
  type MeasuredChunk,
} from './check-size.ts';
import { moduleBytes } from './lib/bundle-modules.ts';

const MANIFEST: Manifest = {
  'index.html': {
    file: 'assets/index-a.js',
    src: 'index.html',
    isEntry: true,
    dynamicImports: ['src/features/chat/route.tsx', 'src/features/new/route.tsx'],
  },
  'src/features/chat/route.tsx': {
    file: 'assets/route-b.js',
    src: 'src/features/chat/route.tsx',
    isDynamicEntry: true,
  },
  'src/features/new/route.tsx': { file: 'assets/route-c.js', src: 'src/features/new/route.tsx', isDynamicEntry: true },
  '_useMutation-d.js': { file: 'assets/useMutation-d.js' },
};

describe('groupChunks', () => {
  it('keys the entry, lazy chunks by source, workers by name, and pools shared scripts and CSS', () => {
    const groups = groupChunks(MANIFEST, [
      'assets/index-a.js',
      'assets/route-b.js',
      'assets/route-c.js',
      'assets/useMutation-d.js',
      'assets/theme-boot-e.js',
      'assets/api.worker-f.js',
      'assets/markdown.worker-g_h.js',
      'assets/index-i.css',
      'assets/route-j.css',
    ]);
    expect(Object.fromEntries(groups.map((group) => [group.key, [group.kind, group.files]]))).toEqual({
      entry: ['entry', ['assets/index-a.js']],
      'src/features/chat/route.tsx': ['lazy', ['assets/route-b.js']],
      'src/features/new/route.tsx': ['lazy', ['assets/route-c.js']],
      shared: ['shared', ['assets/theme-boot-e.js', 'assets/useMutation-d.js']],
      'worker:api': ['worker', ['assets/api.worker-f.js']],
      'worker:markdown': ['worker', ['assets/markdown.worker-g_h.js']],
      css: ['css', ['assets/index-i.css', 'assets/route-j.css']],
    });
  });

  it('counts the chunks the entry imports statically as the entry (they load before first paint)', () => {
    const manifest: Manifest = {
      'index.html': { file: 'assets/index-a.js', src: 'index.html', isEntry: true, imports: ['_shell-b.js'] },
      '_shell-b.js': { file: 'assets/shell-b.js', imports: ['_routes-c.js'] },
      '_routes-c.js': { file: 'assets/routes-c.js' },
      '_useMutation-d.js': { file: 'assets/useMutation-d.js', imports: ['_shell-b.js'] },
    };
    const groups = groupChunks(manifest, [
      'assets/index-a.js',
      'assets/shell-b.js',
      'assets/routes-c.js',
      'assets/useMutation-d.js',
    ]);
    expect(Object.fromEntries(groups.map((group) => [group.key, group.files]))).toEqual({
      entry: ['assets/index-a.js', 'assets/routes-c.js', 'assets/shell-b.js'],
      shared: ['assets/useMutation-d.js'],
    });
  });
});

describe('a lazy chunk counts what loading it downloads', () => {
  // The entry (and its vendor chunk); two routes sharing a widget chunk; a panel the chat route imports lazily,
  // which shares the editor with the documents route and imports the chat route's chunk back.
  const manifest: Manifest = {
    'index.html': {
      file: 'assets/index.js',
      isEntry: true,
      imports: ['_vendor.js'],
      dynamicImports: ['dash.tsx', 'lab.tsx', 'chat.tsx', 'docs.tsx'],
    },
    '_vendor.js': { file: 'assets/vendor.js' },
    'dash.tsx': {
      file: 'assets/dash.js',
      src: 'dash.tsx',
      isDynamicEntry: true,
      imports: ['_widget.js', '_vendor.js'],
    },
    'lab.tsx': { file: 'assets/lab.js', src: 'lab.tsx', isDynamicEntry: true, imports: ['_widget.js'] },
    '_widget.js': { file: 'assets/widget.js', imports: ['_vendor.js'] },
    'chat.tsx': {
      file: 'assets/chat.js',
      src: 'chat.tsx',
      isDynamicEntry: true,
      imports: ['_kit.js'],
      dynamicImports: ['panel.tsx'],
    },
    '_kit.js': { file: 'assets/kit.js' },
    'panel.tsx': {
      file: 'assets/panel.js',
      src: 'panel.tsx',
      isDynamicEntry: true,
      imports: ['_editor.js', 'chat.tsx'],
    },
    'docs.tsx': { file: 'assets/docs.js', src: 'docs.tsx', isDynamicEntry: true, imports: ['_editor.js'] },
    '_editor.js': { file: 'assets/editor.js' },
  };
  const files = Object.values(manifest).map((chunk) => chunk.file);
  const rows = () => Object.fromEntries(groupChunks(manifest, files).map((group) => [group.key, group.files]));

  it('its own chunk, then the shared chunks it imports, minus the entry’s; shared chunks stay in `shared` too', () => {
    expect(rows()).toMatchObject({
      'dash.tsx': ['assets/dash.js', 'assets/widget.js'],
      'lab.tsx': ['assets/lab.js', 'assets/widget.js'],
      'docs.tsx': ['assets/docs.js', 'assets/editor.js'],
      shared: ['assets/editor.js', 'assets/kit.js', 'assets/widget.js'],
      entry: ['assets/index.js', 'assets/vendor.js'],
    });
  });

  it('a chunk imported lazily from another does not count what its importer has loaded', () => {
    expect(rows()['panel.tsx']).toEqual(['assets/panel.js', 'assets/editor.js']);
    expect([...loadsWith(manifest, 'panel.tsx')].sort()).toEqual(['_editor.js', 'panel.tsx']);
    // Imported from the entry too, it can load first: then the chat route's closure counts.
    const both: Manifest = {
      ...manifest,
      'index.html': { ...manifest['index.html'], file: 'assets/index.js', dynamicImports: ['chat.tsx', 'panel.tsx'] },
    };
    expect([...loadsWith(both, 'panel.tsx')].sort()).toEqual(['_editor.js', '_kit.js', 'chat.tsx', 'panel.tsx']);
  });

  it('removing a route moves what it shared into the other’s chunk without changing that route’s row', () => {
    // Without the lab, the bundler folds the widget into the dashboard's chunk: the same code, one file.
    const { 'lab.tsx': _lab, '_widget.js': _widget, ...rest } = manifest;
    const without: Manifest = {
      ...rest,
      'dash.tsx': { file: 'assets/dash2.js', src: 'dash.tsx', isDynamicEntry: true, imports: ['_vendor.js'] },
    };
    const before = rows()['dash.tsx'];
    const after = groupChunks(
      without,
      Object.values(without).map((chunk) => chunk.file),
    ).find((group) => group.key === 'dash.tsx')?.files;
    expect(before).toEqual(['assets/dash.js', 'assets/widget.js']);
    expect(after).toEqual(['assets/dash2.js']);
  });
});

describe('deferred shared chunks', () => {
  it('a chunk only lazy chunks below the routes share (an editor engine and its grammars) is `deferred`', () => {
    const manifest: Manifest = {
      'index.html': { file: 'assets/index-a.js', src: 'index.html', isEntry: true, dynamicImports: ['route.tsx'] },
      'route.tsx': {
        file: 'assets/route-b.js',
        src: 'route.tsx',
        isDynamicEntry: true,
        imports: ['_ui-c.js'],
        dynamicImports: ['runtime.ts', 'grammar.ts'],
      },
      'runtime.ts': { file: 'assets/runtime-d.js', src: 'runtime.ts', isDynamicEntry: true, imports: ['_core-e.js'] },
      'grammar.ts': { file: 'assets/grammar-f.js', src: 'grammar.ts', isDynamicEntry: true, imports: ['_core-e.js'] },
      '_ui-c.js': { file: 'assets/ui-c.js' },
      '_core-e.js': { file: 'assets/core-e.js' },
    };
    const groups = groupChunks(
      manifest,
      Object.values(manifest).map((chunk) => chunk.file),
    );
    const byKey = Object.fromEntries(groups.map((group) => [group.key, group.files]));
    expect(byKey['shared']).toEqual(['assets/ui-c.js']);
    expect(byKey['deferred']).toEqual(['assets/core-e.js']);
    // The engines still count it in their loads.
    expect(byKey['runtime.ts']).toEqual(['assets/runtime-d.js', 'assets/core-e.js']);
  });
});

describe('unreachable lazy chunks', () => {
  it('lists a dynamic entry nothing imports (its import() was dropped) and never fails it', () => {
    const manifest: Manifest = {
      ...MANIFEST,
      'src/app/shell/palette/Dialog.tsx': {
        file: 'assets/Dialog-x.js',
        src: 'src/app/shell/palette/Dialog.tsx',
        isDynamicEntry: true,
      },
    };
    const groups = groupChunks(manifest, ['assets/index-a.js', 'assets/Dialog-x.js']);
    expect(groups.find((group) => group.files.includes('assets/Dialog-x.js'))).toEqual({
      key: 'unreachable:src/app/shell/palette/Dialog.tsx',
      kind: 'unreachable',
      files: ['assets/Dialog-x.js'],
    });
    const report = compareBudgets(
      [
        {
          key: 'unreachable:src/app/shell/palette/Dialog.tsx',
          kind: 'unreachable',
          files: [],
          raw: 1,
          gzip: 99 * KB,
          brotli: 1,
        },
      ],
      { chunks: {}, lazyDefault: 1 },
    );
    expect(report.failures).toEqual([]);
    expect(formatReport(report)).toContain('never loads');
  });
});

const chunk = (key: string, kind: MeasuredChunk['kind'], gzipKb: number): MeasuredChunk => ({
  key,
  kind,
  files: [`assets/${key.replaceAll(/\W/g, '-')}.js`],
  raw: gzipKb * 3 * KB,
  gzip: gzipKb * KB,
  brotli: gzipKb * 0.9 * KB,
});

const BUDGETS: SizeBudgets = {
  chunks: { entry: 100, 'src/features/chat/route.tsx': 20, 'worker:api': 50, 'src/features/gone/route.tsx': 5 },
  lazyDefault: 10,
};

describe('compareBudgets', () => {
  it('passes chunks at or under budget and fails the ones over it', () => {
    const report = compareBudgets(
      [
        chunk('entry', 'entry', 100),
        chunk('src/features/chat/route.tsx', 'lazy', 20.1),
        chunk('worker:api', 'worker', 12),
      ],
      BUDGETS,
    );
    expect(report.failures.map((row) => row.key)).toEqual(['src/features/chat/route.tsx']);
    expect(report.rows.find((row) => row.key === 'entry')).toMatchObject({ budget: 100 * KB, over: false });
  });

  it('gives an unlisted lazy chunk (a new feature) the default budget', () => {
    const small = compareBudgets([chunk('src/features/new/route.tsx', 'lazy', 9)], BUDGETS);
    expect(small.rows[0]).toMatchObject({ budget: 10 * KB, fromDefault: true, over: false });
    const big = compareBudgets([chunk('src/features/new/route.tsx', 'lazy', 11)], BUDGETS);
    expect(big.failures.map((row) => row.key)).toEqual(['src/features/new/route.tsx']);
  });

  it('fails any other chunk without a budget (a new worker must be budgeted)', () => {
    const report = compareBudgets([chunk('worker:search', 'worker', 1)], BUDGETS);
    expect(report.failures[0]).toMatchObject({ key: 'worker:search', budget: undefined, over: true });
  });

  it('reports budgets that match no chunk as stale without failing', () => {
    const report = compareBudgets([chunk('entry', 'entry', 1)], BUDGETS);
    expect(report.stale).toEqual(['src/features/chat/route.tsx', 'worker:api', 'src/features/gone/route.tsx']);
    expect(report.failures).toEqual([]);
  });
});

describe('formatReport', () => {
  it('names the chunk, its size against the budget, and a hint', () => {
    const output = formatReport(compareBudgets([chunk('entry', 'entry', 110)], BUDGETS));
    expect(output).toContain('✗ entry (assets/entry.js): 110.0 kB gzip > budget 100.0 kB (+10.0 kB, 110%).');
    expect(output).toContain('hint: The entry runs before first paint. Lazy-load page code');
    expect(output).toContain('raise the budget in config/budgets.ts');
    expect(output).toContain('// measured 110.0 kB: <why it grew>\n      entry: 121,');
  });

  it('suggests the budget line to paste, quoting path keys', () => {
    expect(suggestedBudgetLine('src/features/dashboard/route.tsx', 5_500)).toBe(
      "// measured 5.5 kB: <why it grew>\n'src/features/dashboard/route.tsx': 6.5,",
    );
  });

  it('names a lazy row by its own chunk and how many shared chunks it loads', () => {
    const row = {
      ...chunk('src/features/chat/route.tsx', 'lazy', 25),
      files: ['assets/a.js', 'assets/b.js', 'assets/c.js'],
    };
    const output = formatReport(compareBudgets([row], BUDGETS));
    expect(output).toContain('✗ src/features/chat/route.tsx (assets/a.js + 2 chunk(s) it loads): 25.0 kB gzip');
    expect(output).toContain('hint: This is what opening it downloads');
  });

  it('tells how to budget a chunk that has none', () => {
    const output = formatReport(compareBudgets([chunk('worker:search', 'worker', 1)], BUDGETS));
    expect(output).toContain("Add 'worker:search' to config/budgets.ts");
  });
});

describe('worker rows', () => {
  it('count a worker’s static imports with it and its on-demand chunks as `worker:<name>:lazy`', () => {
    const imports: Readonly<Record<string, FileImports>> = {
      'assets/api.worker-a.js': {
        static: ['assets/worker-chunk-define-b.js'],
        dynamic: ['assets/worker-chunk-finance-c.js', 'assets/worker-chunk-mail-d.js'],
      },
      'assets/worker-chunk-finance-c.js': {
        static: ['assets/worker-chunk-define-b.js', 'assets/worker-chunk-paginate-e.js'],
        dynamic: [],
      },
    };
    const groups = groupChunks(
      MANIFEST,
      [
        'assets/index-a.js',
        'assets/api.worker-a.js',
        'assets/worker-chunk-define-b.js',
        'assets/worker-chunk-finance-c.js',
        'assets/worker-chunk-mail-d.js',
        'assets/worker-chunk-paginate-e.js',
        'assets/worker-chunk-orphan-f.js',
      ],
      (file) => imports[file] ?? { static: [], dynamic: [] },
    );
    const byKey = Object.fromEntries(groups.map((group) => [group.key, [group.kind, group.files]]));
    expect(byKey['worker:api']).toEqual(['worker', ['assets/api.worker-a.js', 'assets/worker-chunk-define-b.js']]);
    expect(byKey['worker:api:lazy']).toEqual([
      'worker',
      ['assets/worker-chunk-finance-c.js', 'assets/worker-chunk-mail-d.js', 'assets/worker-chunk-paginate-e.js'],
    ]);
    // A worker chunk no worker reaches is never a main-thread script.
    expect(byKey['unreachable:worker-chunks']).toEqual(['unreachable', ['assets/worker-chunk-orphan-f.js']]);
    expect(byKey['shared']).toBeUndefined();
  });

  it('reads static and dynamic imports from built ES code', () => {
    const code =
      'import{a as b}from"./worker-chunk-x-1.js";import"./side-2.js";const m=()=>import(`./worker-chunk-y-3.js`);';
    expect(importsInCode('assets/api.worker-a.js', code)).toEqual({
      static: ['assets/worker-chunk-x-1.js', 'assets/side-2.js'],
      dynamic: ['assets/worker-chunk-y-3.js'],
    });
  });
});

describe('the growth guard', () => {
  const entry = (gzipKb: number): MeasuredChunk => ({ ...chunk('entry', 'entry', gzipKb), raw: gzipKb * 3 * KB });
  const baseline = {
    rows: {
      entry: baselineRow(
        100 * KB,
        new Map([
          ['src/copy/en/ui.ts', 30_000],
          ['node_modules/react-dom', 200_000],
        ]),
      ),
    },
  };

  it('passes growth up to the limit, and fails more with the modules that grew', () => {
    const modules = new Map([
      ['src/copy/en/ui.ts', 30_000],
      ['node_modules/react-dom', 200_000],
      ['src/copy/en/finance.ts', 9_000],
    ]);
    expect(growthOver([entry(100 + GROWTH_LIMIT / KB)], baseline, () => modules)).toEqual([]);
    const growths = growthOver([entry(103)], baseline, () => modules);
    expect(growths.map((growth) => growth.row.key)).toEqual(['entry']);
    expect(growths[0]?.changes[0]).toEqual({ module: 'src/copy/en/finance.ts', before: 0, after: 9_000 });
    const text = formatGrowth(growths);
    expect(text).toContain('entry grew 3.0 kB gzip');
    expect(text).toContain('src/copy/en/finance.ts (new)');
    expect(text).toContain('pnpm check:size --record');
  });

  it('watches only the entry and the workers', () => {
    const lazy = chunk('src/features/chat/route.tsx', 'lazy', 500);
    expect(growthOver([lazy], { rows: { [lazy.key]: { gzip: 1, modules: {} } } }, () => new Map())).toEqual([]);
  });
});

describe('module attribution (scripts/lib/bundle-modules.ts)', () => {
  it('counts each generated byte for the source its mapping segment names', () => {
    // Two segments on one line: columns 0 (source 0) and 6 (source 1).
    const map = {
      sources: ['../src/a.ts', '../node_modules/.pnpm/x@1.0.0/node_modules/x/index.js'],
      mappings: 'AAAA,MCAA',
    };
    const bytes = moduleBytes('const a=1;b()', map);
    expect(bytes.get('src/a.ts')).toBe(6);
    expect(bytes.get('node_modules/x')).toBe(7);
  });
});

describe('config/budgets.ts', () => {
  it('budgets the entry, shared scripts, CSS and every worker the app spawns', () => {
    for (const key of ['entry', 'shared', 'css', 'worker:api', 'worker:markdown']) {
      expect(SIZE_BUDGETS.chunks[key], key).toBeGreaterThan(0);
    }
  });
});
