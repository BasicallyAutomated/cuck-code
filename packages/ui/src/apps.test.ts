/**
 * `@cuckcode/ui/apps` (CC16, the kit half of C2c.1): the entry a Front Pages host imports is the SAME code as the
 * app's contract and the kit's root entry, and it leaves out only the Vite-only code frame.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as contract from '../../../src/api/contract/index.ts';
import * as apps from './apps.ts';
import * as root from './index.ts';

/** In the root entry, out of `./apps`: they read `?raw` and `import.meta.env`, which only a Vite host provides. */
const VITE_ONLY = ['AppCodeFrame', 'appRuntimePage'];

const appsExports = apps as unknown as Readonly<Record<string, unknown>>;
const rootExports = root as unknown as Readonly<Record<string, unknown>>;
const contractExports = contract as unknown as Readonly<Record<string, unknown>>;

const isAppsName = (name: string): boolean => /^(App[A-Z]|APP_BLOCKS$|withoutAppBlocks$|useApp[A-Z])/.test(name);

describe('@cuckcode/ui/apps', () => {
  it('is the subpath the package exports', () => {
    const manifest = JSON.parse(readFileSync(path.join(import.meta.dirname, '..', 'package.json'), 'utf8')) as {
      readonly exports: Readonly<Record<string, string>>;
    };
    expect(manifest.exports['./apps']).toBe('./src/apps.ts');
  });

  it('carries the page format, validator and expressions as the very values the app contract exports', () => {
    const names = [
      'APP_SCHEMA_VERSION',
      'APP_LIMITS',
      'APP_BLOCK_SPECS',
      'APP_BLOCK_TYPES',
      'APP_ID_PATTERN',
      'walkBlocks',
      'validateAppDocument',
      'validateAppRecord',
      'formatAppIssues',
      'parseAppExpression',
      'evaluateAppExpression',
      'namesIn',
      'APP_QUOTAS',
      'collectionsOf',
    ];
    for (const name of names) {
      expect(appsExports[name], name).toBeDefined();
      expect(appsExports[name], name).toBe(contractExports[name]);
    }
  });

  it('has every Apps export of the root entry, by reference, except the Vite-only code frame', () => {
    const fromRoot = Object.keys(rootExports).filter(isAppsName);
    expect(fromRoot.length).toBeGreaterThan(20);
    for (const name of fromRoot) {
      if (VITE_ONLY.includes(name)) expect(appsExports[name], name).toBeUndefined();
      else expect(appsExports[name], name).toBe(rootExports[name]);
    }
    for (const name of ['StringsProvider', 'UiProvider']) expect(appsExports[name], name).toBe(rootExports[name]);
  });

  it('validates and evaluates through the entry', () => {
    const page = {
      schemaVersion: apps.APP_SCHEMA_VERSION,
      kind: 'blocks',
      variables: [{ id: 'rate', label: 'Rate', type: 'number', initial: 4 }],
      blocks: [{ id: 'a', type: 'stat', label: 'Total', value: { kind: 'expression', expression: 'rate * 10' } }],
    };
    expect(apps.validateAppDocument(page).ok).toBe(true);
    const unknownName = apps.validateAppDocument({
      ...page,
      blocks: [{ id: 'a', type: 'stat', label: 'Total', value: { kind: 'expression', expression: 'nope * 10' } }],
    });
    expect(unknownName.ok).toBe(false);
    const parsed = apps.parseAppExpression('rate * 10 + 2');
    expect(parsed.ok && apps.evaluateAppExpression(parsed.node, (name) => (name === 'rate' ? 4 : undefined))).toBe(42);
  });
});
