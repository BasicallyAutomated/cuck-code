/**
 * The portability harness itself: an empty package mounts in the bare host with nothing to report, and each check
 * catches what it exists for (a planted `new Function`, a global selector, a computed import).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkPackage, scanCss, scanJs } from './check.ts';
import { scanHostReact, scanPackageHostReact } from './host-react.ts';
import { PORTABLE_PACKAGES } from './packages.ts';

const out = mkdtempSync(path.join(os.tmpdir(), 'portability-test-'));
afterAll(() => {
  rmSync(out, { recursive: true, force: true });
});
const fixture = (name: string) => ({
  name,
  dir: path.join(import.meta.dirname, 'fixtures', name),
  entry: './index.ts',
});

describe('portability check', () => {
  it('mounts an empty package in the bare host with no finding', async () => {
    const report = await checkPackage(fixture('empty'), out);
    expect(report.findings).toEqual([]);
    expect(report.exportNames).toEqual([]);
  }, 60_000);

  it('reports a planted new Function (the negative control)', async () => {
    const report = await checkPackage(fixture('planted-eval'), out);
    expect(report.exportNames).toEqual(['compiled']);
    expect(report.findings.map((finding) => finding.kind)).toEqual(['eval']);
  }, 60_000);

  it('scans JS for every eval shape and nothing else', () => {
    const kinds = (code: string) => scanJs(code, 'x.js').length;
    expect(kinds('eval("1")')).toBe(1);
    expect(kinds('new Function("a", "return a")')).toBe(1);
    expect(kinds('Function("return this")()')).toBe(1);
    expect(kinds('import(name)')).toBe(1);
    expect(kinds('import("./chunk.js"); obj.eval(x); evaluate(x); myFunction(x)')).toBe(0);
  });

  it('scans CSS for global selectors only', () => {
    expect(scanCss(':root { --a: 1 }', 'a.css')).toHaveLength(1);
    expect(scanCss('body{margin:0}', 'a.css')).toHaveLength(1);
    expect(scanCss('.kit, * { box-sizing: border-box }', 'a.css')).toHaveLength(1);
    expect(scanCss('.kit * { box-sizing: border-box }', 'a.css')).toEqual([]);
    expect(scanCss('@layer components { .kit-button:hover { color: red } }', 'a.css')).toEqual([]);
    expect(scanCss("/* body { x } */ :root[data-theme='dark'] .kit-a { color: red }", 'a.css')).toEqual([]);
    expect(scanCss(":root[data-theme='dark'] { color-scheme: dark }", 'a.css')).toHaveLength(1);
  });

  it('reports a React API the oldest host lacks, imported from react (the host-react negative control)', async () => {
    const report = await checkPackage(fixture('host-react'), out);
    expect(report.exportNames).toEqual(['onEvent']);
    expect(report.findings.map((finding) => finding.kind)).toEqual(['host-react']);
    expect(report.findings[0]?.detail).toContain('use-effect-event.ts');
  }, 60_000);

  it('scans source for every way a host-missing React name is reached, and nothing else', () => {
    const found = (code: string) => scanHostReact(code, 'x.tsx').length;
    expect(found("import { useEffect, useEffectEvent } from 'react';")).toBe(1);
    expect(found("import {\n  useId,\n  useEffectEvent as onEvent,\n} from 'react';")).toBe(1);
    expect(found("import { Activity } from 'react';")).toBe(1);
    expect(found("export { ViewTransition } from 'react';")).toBe(1);
    expect(found("import * as React from 'react';\nconst f = React.useEffectEvent(g);")).toBe(1);
    expect(found("import R, { useState } from 'react';\n<R.Activity mode='hidden' />")).toBe(1);
    expect(found("import type { Activity } from 'react';")).toBe(0);
    expect(found("import { useEffectEvent } from '../lib/use-effect-event.ts';")).toBe(0);
    expect(found("import { useEffect } from 'react';\nconst x = other.useEffectEvent;")).toBe(0);
    expect(found("import * as React from 'react';\nReact.useEffect(() => {});")).toBe(0);
  });

  it('finds no host-missing React import in any portable package', () => {
    for (const pkg of PORTABLE_PACKAGES) expect(scanPackageHostReact(pkg.dir), pkg.name).toEqual([]);
  });
});
