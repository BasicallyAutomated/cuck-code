/**
 * Symbols (design § 8, proof row "symbols: per-language fixtures, spans exact; call resolution cascade confidences"):
 *
 *  - per language, tree-sitter finds the definitions with their exact line spans, kinds, scope chains, exports,
 *    imports and calls (TypeScript, TSX, Python, Rust, Go, C++, C header, Java, Bash);
 *  - the regex fallback finds definitions and imports for SQL and Prisma (no grammar) and for a file tree-sitter
 *    declines (a zero parse budget);
 *  - chunks cut at symbol boundaries cover every line once, and an oversize class splits by its methods;
 *  - imports resolve by each language's rules; calls by the cascade, whose ORDER is load-bearing (mutant: putting
 *    unique-name before import-map answers a weaker resolution for an imported name).
 */
import { describe, expect, it } from 'vitest';
import { analyzeCode } from './analyze.ts';
import { castChunks } from './cast.ts';
import { analyzeWithRegex } from './regex-fallback.ts';
import {
  buildCallIndex,
  buildResolverIndex,
  CALL_CASCADE,
  resolveCall,
  resolveImport,
  type Resolution,
  type SymbolEntry,
} from './resolve.ts';
import type { FileAnalysis } from './types.ts';

const analyze = async (path: string, text: string): Promise<FileAnalysis> => {
  const analysis = await analyzeCode(path, text);
  if (analysis === null) throw new Error(`no analysis for ${path}`);
  return analysis;
};

const spans = (analysis: FileAnalysis) =>
  analysis.symbols.map(
    (symbol) =>
      `${symbol.kind} ${symbol.qualifiedName} ${String(symbol.startLine)}-${String(symbol.endLine)}${symbol.exported ? ' exp' : ''}`,
  );

describe('tree-sitter symbols', () => {
  it('TypeScript: classes, methods, functions, consts, types, routes, tests, imports, calls, heritage', async () => {
    const source = [
      "import { stampCosts, type Cost } from './costs.ts';", // 1
      "import * as shared from '@autohub/shared';", // 2
      '/** The one sink. */', // 3
      'export class CostTrackingService extends BaseService implements Sink {', // 4
      '  stampCosts(input: Cost[]): number {', // 5
      '    return stampCosts(input) + this.helper();', // 6
      '  }', // 7
      '  private helper() {', // 8
      '    return shared.businessDateString(1);', // 9
      '  }', // 10
      '}', // 11
      'export const MAX = 3;', // 12
      'export const run = async (n: number) => n;', // 13
      'type Local = { a: number };', // 14
      "routes.add('listOrgs', {}, async () => ({}));", // 15
      "it('stamps once', () => {});", // 16
    ].join('\n');
    const analysis = await analyze('apps/server/src/core/services/CostTrackingService.ts', source);
    expect(analysis.analyzer).toBe('tree-sitter:typescript');
    expect(analysis.fallback).toBe(false);
    expect(spans(analysis)).toEqual([
      'class CostTrackingService 4-11 exp',
      'method CostTrackingService.stampCosts 5-7',
      'method CostTrackingService.helper 8-10',
      'const MAX 12-12 exp',
      'function run 13-13 exp',
      'type Local 14-14',
      'route listOrgs 15-15',
      'test stamps once 16-16',
    ]);
    expect(analysis.symbols[0]?.doc).toBe('The one sink.');
    expect(analysis.symbols[1]?.signature).toBe('stampCosts(input: Cost[]): number');
    expect(analysis.imports.map((value) => [value.spec, value.names.join(','), value.line])).toEqual([
      ['./costs.ts', 'stampCosts,Cost', 1],
      ['@autohub/shared', '', 2],
    ]);
    const refs = analysis.refs.map((ref) => `${ref.kind} ${ref.receiver ?? ''}.${ref.name}@${String(ref.from)}`);
    expect(refs).toContain('extends .BaseService@0');
    expect(refs).toContain('implements .Sink@0');
    expect(refs).toContain('calls .stampCosts@1');
    expect(refs).toContain('calls this.helper@1');
    expect(refs).toContain('calls shared.businessDateString@2');
  });

  it('TSX: a PascalCase function is a component', async () => {
    const analysis = await analyze(
      'src/features/code/views/Panel.tsx',
      'export function Panel() {\n  return <div />;\n}\nfunction helper() {}\n',
    );
    expect(spans(analysis)).toEqual(['component Panel 1-3 exp', 'function helper 4-4']);
  });

  it('Python: classes, methods, docstrings, tests, routes, from-imports, attribute calls', async () => {
    const source = [
      'from .core.node import Node, compute_hash', // 1
      'import numpy as np', // 2
      '', // 3
      'class _PacerClock(Base):', // 4
      '    """Reads the media clock."""', // 5
      '    def now(self):', // 6
      '        return np.floor(compute_hash(self))', // 7
      '', // 8
      '@router.get("/api/clock")', // 9
      'def clock_route():', // 10
      '    return _PacerClock().now()', // 11
      '', // 12
      'def test_pacer():', // 13
      '    assert clock_route()', // 14
    ].join('\n');
    const analysis = await analyze('cutcor/api/server.py', source);
    expect(spans(analysis)).toEqual([
      'class _PacerClock 4-7',
      'method _PacerClock.now 6-7 exp',
      'route GET /api/clock 9-9 exp',
      'function clock_route 10-11 exp',
      'test test_pacer 13-14 exp',
    ]);
    expect(analysis.symbols[0]?.doc).toBe('Reads the media clock.');
    expect(analysis.imports.map((value) => `${value.spec}:${value.names.join(',')}`)).toEqual([
      '.core.node:Node,compute_hash',
      'numpy:',
    ]);
    const refs = analysis.refs.map((ref) => `${ref.kind} ${ref.receiver ?? ''}.${ref.name}`);
    expect(refs).toEqual(
      expect.arrayContaining(['extends .Base', 'calls np.floor', 'calls .compute_hash', 'calls .now']),
    );
  });

  it('Rust: structs, impls, methods, traits, uses, mods, macros', async () => {
    const source = [
      'use crate::clock::MediaClock;', // 1
      'mod helpers;', // 2
      '/// A pacer.', // 3
      'pub struct Pacer { rate: f64 }', // 4
      'impl Tick for Pacer {', // 5
      '    fn tick(&self) -> f64 { helpers::scale(self.rate) }', // 6
      '}', // 7
      'pub trait Tick { fn tick(&self) -> f64; }', // 8
    ].join('\n');
    const analysis = await analyze('polycor/native/src/pacer.rs', source);
    expect(spans(analysis)).toEqual([
      'struct Pacer 4-4 exp',
      'impl Pacer 5-7',
      'method Pacer.tick 6-6',
      'trait Tick 8-8 exp',
      'method Tick.tick 8-8',
    ]);
    expect(analysis.symbols[0]?.doc).toBe('A pacer.');
    expect(analysis.imports.map((value) => `${value.kind}:${value.spec}`)).toEqual([
      'use:crate::clock::MediaClock',
      'mod:helpers',
    ]);
    const refs = analysis.refs.map((ref) => `${ref.kind} ${ref.receiver ?? ''}.${ref.name}`);
    expect(refs).toEqual(expect.arrayContaining(['implements .Tick', 'calls helpers.scale']));
  });

  it('Go: functions, methods with their receiver type, types, imports', async () => {
    const source = [
      'package clock', // 1
      'import "example.com/app/util"', // 2
      'type Clock struct{ at int }', // 3
      'func (c *Clock) Now() int { return util.Max(c.at) }', // 4
      'func helper() {}', // 5
    ].join('\n');
    const analysis = await analyze('internal/clock/clock.go', source);
    expect(spans(analysis)).toEqual(['struct Clock 3-3 exp', 'method Clock.Now 4-4 exp', 'function helper 5-5']);
    expect(analysis.imports.map((value) => value.spec)).toEqual(['example.com/app/util']);
    expect(analysis.refs.map((ref) => `${ref.receiver ?? ''}.${ref.name}`)).toContain('util.Max');
  });

  it('C++: namespaces, classes, out-of-line methods, includes; a C header keeps its prototypes', async () => {
    const cpp = [
      '#include "media_clock.h"', // 1
      '#include <vector>', // 2
      'namespace sampleshop {', // 3
      'class WallClock : public MediaClock {', // 4
      ' public:', // 5
      '  double now() const;', // 6
      '};', // 7
      'double WallClock::now() const { return tick(); }', // 8
      '}', // 9
    ].join('\n');
    const analysis = await analyze('shared/native/src/wall_clock.cpp', cpp);
    expect(spans(analysis)).toEqual([
      'namespace sampleshop 3-9 exp',
      'class sampleshop.WallClock 4-7 exp',
      'method sampleshop.WallClock.now 6-6 exp',
      'method sampleshop.WallClock.now 8-8 exp',
    ]);
    expect(analysis.imports.map((value) => `${value.system ? 'sys' : 'local'}:${value.spec}`)).toEqual([
      'local:media_clock.h',
      'sys:vector',
    ]);
    expect(analysis.refs.map((ref) => `${ref.kind} ${ref.name}`)).toEqual(
      expect.arrayContaining(['extends MediaClock', 'calls tick']),
    );
    const header = await analyze(
      'shared/native/include/sampleshop/pixel_divergence.h',
      'double pixel_divergence(const float* a, int n);\n#define PD_MAX 4\n',
    );
    expect(spans(header)).toEqual(['function pixel_divergence 1-1 exp', 'macro PD_MAX 2-2 exp']);
  });

  it('Java and Bash', async () => {
    const java = await analyze(
      'src/main/java/a/b/Clock.java',
      'package a.b;\nimport a.c.Util;\npublic class Clock {\n  public int now() { return Util.max(1); }\n}\n',
    );
    expect(spans(java)).toEqual(['class Clock 3-5 exp', 'method Clock.now 4-4 exp']);
    expect(java.imports.map((value) => value.spec)).toEqual(['a.c.Util']);
    const bash = await analyze('scripts/build.sh', 'build() {\n  echo hi\n}\nbuild\n');
    expect(spans(bash)).toEqual(['function build 1-3 exp']);
  });
});

describe('the regex fallback', () => {
  it('SQL tables and Prisma models (no grammar)', async () => {
    const sql = await analyze(
      'server/migrations/0001.sql',
      'create table knowledge_bases (\n  id uuid\n);\ncreate index kb_org on knowledge_bases (org_id);\n',
    );
    expect(sql.analyzer).toBe('regex:sql');
    expect(spans(sql)).toEqual(['table knowledge_bases 1-3 exp', 'other kb_org 4-4 exp']);
    const prisma = await analyze('packages/db/prisma/schema.prisma', 'model CostEntry {\n  id String\n}\n');
    expect(spans(prisma)).toEqual(['table CostEntry 1-3 exp']);
  });

  it('takes over a file tree-sitter declines (no parse budget left)', async () => {
    const analysis = await analyzeCode('a.ts', 'export function f() {}\n', { parseMs: -1 });
    expect(analysis?.fallback).toBe(true);
    expect(analysis?.symbols.map((symbol) => symbol.name)).toEqual(['f']);
  });

  it('Python methods nest under their class', () => {
    const analysis = analyzeWithRegex('class A:\n    def m(self):\n        pass\ndef f():\n    pass\n', 'python');
    expect(analysis.symbols.map((symbol) => `${symbol.kind} ${symbol.qualifiedName}`)).toEqual([
      'class A',
      'method A.m',
      'function f',
    ]);
  });
});

describe('cAST chunks', () => {
  it('cover every line exactly once and merge small neighbours', async () => {
    const source = Array.from(
      { length: 30 },
      (_, i) => `export function f${String(i)}() { return ${String(i)}; }`,
    ).join('\n');
    const analysis = await analyze('a.ts', source);
    const lines = analysis.chunks.flatMap((chunk) =>
      Array.from({ length: chunk.endLine - chunk.startLine + 1 }, (_, i) => chunk.startLine + i),
    );
    expect(lines).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
    expect(analysis.chunks.length).toBeLessThan(30);
  });

  it('splits an oversize class by its methods, scoped under the class', async () => {
    const body = (name: string) => `  ${name}() {\n${`    const value = "${'x'.repeat(60)}";\n`.repeat(12)}  }`;
    const source = `export class Big {\n${['a', 'b', 'c', 'd'].map(body).join('\n')}\n}\n`;
    const analysis = await analyze('big.ts', source);
    expect(analysis.chunks.length).toBeGreaterThan(1);
    expect(analysis.chunks.every((chunk) => chunk.headingPath === 'Big')).toBe(true);
    expect(analysis.chunks.at(-1)?.endLine).toBe(source.split('\n').length);
  });

  it('splits at line ends only when a unit has no children', () => {
    const text = Array.from({ length: 10 }, () => 'x'.repeat(400)).join('\n');
    const chunks = castChunks(text, [{ startLine: 1, endLine: 10, symbol: 0, scopeName: 'S', children: () => [] }]);
    expect(chunks.map((chunk) => [chunk.startLine, chunk.endLine])).toEqual([
      [1, 3],
      [4, 6],
      [7, 9],
      [10, 10],
    ]);
  });
});

describe('import resolution', () => {
  const index = buildResolverIndex(
    [
      'apps/server/src/core/services/CostTrackingService.ts',
      'apps/server/src/core/services/BaseService.ts',
      'apps/server/src/modules/launchsite/router.ts',
      'packages/shared/src/index.ts',
      'packages/shared/src/utils/datetime.ts',
      'apps/web/src/lib/a.tsx',
      'compositor/core/node.py',
      'compositor/core/__init__.py',
      'compositor/api/server.py',
      'shared/native/include/sampleshop/media_clock.h',
      'shared/native/src/wall_clock.cpp',
      'crates/agent/src/lib.rs',
      'crates/agent/src/kiosk/mod.rs',
      'crates/agent/src/kiosk/page_health.rs',
    ],
    [
      { path: 'packages/shared/package.json', text: '{ "name": "@autohub/shared" }' },
      {
        path: 'apps/web/tsconfig.json',
        text: '{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"] } } } // c',
      },
    ],
  );
  const imp = (
    from: string,
    language: Parameters<typeof resolveImport>[2],
    spec: string,
    kind = 'import',
    system = false,
  ) => resolveImport(index, from, language, spec, kind, system);

  it('resolves by each language’s rules', () => {
    const service = 'apps/server/src/core/services/CostTrackingService.ts';
    expect(imp(service, 'typescript', './BaseService.js')).toEqual({
      kind: 'file',
      path: 'apps/server/src/core/services/BaseService.ts',
      resolution: 'import-map',
    });
    expect(imp(service, 'typescript', '@autohub/shared')).toEqual({
      kind: 'file',
      path: 'packages/shared/src/index.ts',
      resolution: 'import-map',
    });
    expect(imp(service, 'typescript', '@autohub/shared/utils/datetime')).toMatchObject({
      path: 'packages/shared/src/utils/datetime.ts',
    });
    expect(imp(service, 'typescript', 'react')).toEqual({ kind: 'external', id: 'npm:react' });
    expect(imp('apps/web/src/x.ts', 'typescript', '@/lib/a')).toMatchObject({ path: 'apps/web/src/lib/a.tsx' });
    expect(imp('compositor/api/server.py', 'python', '..core.node')).toMatchObject({ path: 'compositor/core/node.py' });
    expect(imp('compositor/api/server.py', 'python', 'compositor.core')).toMatchObject({
      path: 'compositor/core/__init__.py',
    });
    expect(imp('compositor/api/server.py', 'python', 'numpy')).toEqual({ kind: 'external', id: 'py:numpy' });
    expect(imp('shared/native/src/wall_clock.cpp', 'cpp', 'sampleshop/media_clock.h', 'include')).toEqual({
      kind: 'file',
      path: 'shared/native/include/sampleshop/media_clock.h',
      resolution: 'suffix',
    });
    expect(imp('shared/native/src/wall_clock.cpp', 'cpp', 'vector', 'include', true)).toEqual({
      kind: 'external',
      id: 'c:vector',
    });
    expect(imp('crates/agent/src/lib.rs', 'rust', 'kiosk', 'mod')).toMatchObject({
      path: 'crates/agent/src/kiosk/mod.rs',
    });
    expect(imp('crates/agent/src/kiosk/mod.rs', 'rust', 'crate::kiosk::page_health::check', 'use')).toMatchObject({
      path: 'crates/agent/src/kiosk/page_health.rs',
    });
    expect(imp('crates/agent/src/kiosk/mod.rs', 'rust', 'serde::Deserialize', 'use')).toEqual({
      kind: 'external',
      id: 'crate:serde',
    });
  });
});

describe('call resolution cascade', () => {
  const entry = (id: string, filePath: string, name: string, qualifiedName = name): SymbolEntry => ({
    id,
    fileId: `f:${filePath}`,
    filePath,
    name,
    qualifiedName,
  });
  const symbols = [
    entry('s1', 'core/costs.ts', 'stampCosts', 'CostTrackingService.stampCosts'),
    entry('s2', 'mod/a/local.ts', 'helper'),
    entry('s3', 'mod/b/other.ts', 'helper'),
    entry('s4', 'mod/a/sibling.ts', 'sibling'),
    entry('s5', 'mod/z/x.ts', 'render', 'Panel.render'),
    entry('s6', 'mod/z/y.ts', 'render', 'Chart.render'),
    entry('s7', 'mod/z/w.ts', 'ComputeHash'),
  ];
  const index = buildCallIndex(symbols);
  const site = (name: string, overrides: Partial<Parameters<typeof resolveCall>[1]> = {}) => ({
    fromFileId: 'f:mod/a/local.ts',
    fromFilePath: 'mod/a/local.ts',
    name,
    receiver: null,
    importedFiles: new Set<string>(),
    fromSymbolId: null,
    ...overrides,
  });
  const how = (target: ReturnType<typeof resolveCall>) =>
    target === null ? null : `${target.symbol.id} ${target.resolution} ${String(target.confidence)}`;

  it('each step answers with its own confidence', () => {
    expect(how(resolveCall(index, site('stampCosts', { importedFiles: new Set(['f:core/costs.ts']) })))).toBe(
      's1 import-map 0.95',
    );
    expect(how(resolveCall(index, site('helper')))).toBe('s2 same-file 0.9');
    expect(how(resolveCall(index, site('sibling')))).toBe('s4 same-module 0.8');
    expect(how(resolveCall(index, site('stampCosts')))).toBe('s1 unique-name 0.7');
    expect(how(resolveCall(index, site('render', { receiver: 'Chart' })))).toBe('s6 suffix 0.5');
    expect(how(resolveCall(index, site('computehash')))).toBe('s7 fuzzy 0.3');
    expect(resolveCall(index, site('render'))).toBeNull();
  });

  it('mutant: unique-name before import-map answers the weaker resolution, so the order is load-bearing', () => {
    const imported = site('stampCosts', { importedFiles: new Set(['f:core/costs.ts']) });
    const mutated: Resolution[] = ['unique-name', ...CALL_CASCADE.filter((step) => step !== 'unique-name')];
    expect(how(resolveCall(index, imported, mutated))).toBe('s1 unique-name 0.7');
    expect(how(resolveCall(index, imported))).toBe('s1 import-map 0.95');
  });
});
