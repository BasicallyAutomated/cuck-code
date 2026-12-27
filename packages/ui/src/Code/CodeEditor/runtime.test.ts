/**
 * The engine's pure helpers: LSP positions ↔ offsets, the props' diagnostics, minimal outside changes, the echoes of
 * its own edits; the theme.
 */
import { Text } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
// eslint-disable-next-line local/no-path-imports -- the syntax scope vocabulary, brand-independent (see theme.ts).
import { SYNTAX_SCOPES } from '../../../../../brand/syntax-scopes.ts';
import { EchoLedger, minimalChange, offsetOf, positionOf, toDiagnostics } from './runtime.ts';
import { CODE_HIGHLIGHT_RULES } from './theme.ts';

const doc = Text.of(['const a = 1;', '', 'export default a;']);

describe('LSP positions', () => {
  it('maps 0-based lines and characters to offsets and back', () => {
    expect(offsetOf(doc, { line: 0, character: 6 })).toBe(6);
    expect(offsetOf(doc, { line: 2, character: 0 })).toBe(14);
    expect(positionOf(doc, 14)).toEqual({ line: 2, character: 0 });
    expect(positionOf(doc, 6)).toEqual({ line: 0, character: 6 });
  });

  it('clamps positions outside the document (a stale diagnostic never throws)', () => {
    expect(offsetOf(doc, { line: 99, character: 99 })).toBe(doc.length);
    expect(offsetOf(doc, { line: -1, character: -5 })).toBe(0);
    expect(offsetOf(doc, { line: 0, character: 500 })).toBe(12);
    expect(positionOf(doc, 10_000)).toEqual({ line: 2, character: 17 });
  });
});

describe('toDiagnostics', () => {
  it('turns the proxy’s diagnostics into ranges, keeping severity, message and source', () => {
    const [first, empty] = toDiagnostics(doc, [
      {
        range: { start: { line: 0, character: 6 }, end: { line: 0, character: 7 } },
        severity: 'error',
        message: 'Cannot redeclare a.',
        source: 'typescript',
        code: '2451',
      },
      {
        range: { start: { line: 2, character: 0 }, end: { line: 2, character: 0 } },
        severity: 'hint',
        message: 'Prefer a named export.',
        source: null,
        code: null,
      },
    ]);
    expect(first).toEqual({
      from: 6,
      to: 7,
      severity: 'error',
      message: 'Cannot redeclare a.',
      source: 'typescript 2451',
    });
    // An empty range still marks one character, so the underline shows.
    expect(empty).toEqual({ from: 14, to: 15, severity: 'hint', message: 'Prefer a named export.' });
  });
});

describe('minimalChange', () => {
  it('keeps the common prefix and suffix', () => {
    expect(minimalChange('const a = 1;', 'const b = 1;')).toEqual({ from: 6, to: 7, insert: 'b' });
    expect(minimalChange('abc', 'abXYc')).toEqual({ from: 2, to: 2, insert: 'XY' });
    expect(minimalChange('abc', 'abc')).toBeNull();
    expect(minimalChange('', 'new')).toEqual({ from: 0, to: 0, insert: 'new' });
  });
});

describe('EchoLedger', () => {
  it('recognises a value the editor sent, an older one too, and acknowledges everything up to it', () => {
    const echoes = new EchoLedger();
    echoes.sent('a');
    echoes.sent('ab');
    echoes.sent('abc');
    // The owner rendered late: it hands back 'ab' while the document is already 'abc'.
    expect(echoes.acknowledge('ab')).toBe(true);
    expect(echoes.acknowledge('a')).toBe(false);
    expect(echoes.acknowledge('abc')).toBe(true);
    expect(echoes.acknowledge('abc')).toBe(false);
  });

  it('treats any other value as an outside change, and forgets everything on clear', () => {
    const echoes = new EchoLedger();
    echoes.sent('x');
    expect(echoes.acknowledge('outside')).toBe(false);
    echoes.clear();
    expect(echoes.acknowledge('x')).toBe(false);
  });

  it('a value sent twice is acknowledged at its last sending', () => {
    const echoes = new EchoLedger();
    echoes.sent('x');
    echoes.sent('xy');
    echoes.sent('x');
    expect(echoes.acknowledge('x')).toBe(true);
    expect(echoes.acknowledge('xy')).toBe(false);
  });
});

describe('the code theme', () => {
  it('maps highlight tags only onto the brand’s syntax scopes', () => {
    const scopes = new Set<string>(SYNTAX_SCOPES);
    for (const [, scope] of CODE_HIGHLIGHT_RULES) expect(scopes.has(scope)).toBe(true);
    // The scopes code needs most are all mapped.
    const mapped = new Set(CODE_HIGHLIGHT_RULES.map(([, scope]) => scope));
    for (const scope of ['keyword', 'string', 'number', 'comment', 'title', 'type', 'property', 'operator'] as const) {
      expect(mapped.has(scope)).toBe(true);
    }
  });
});
