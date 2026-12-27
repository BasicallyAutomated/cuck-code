/**
 * AR.9: safe defaults on a stranger's machine — network off, Bypass held by nobody, no telemetry. Each assertion
 * reads the real default (not a copy of it), and the telemetry scan has a negative control: a planted endpoint is
 * caught, so a clean result means something.
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CAPABILITIES } from '../../config/capabilities.ts';
import { parseCliArgs } from '../../packages/cli/src/args.ts';
import { DEFAULT_SETTINGS, parseSetting } from '../../packages/cli/src/config.ts';
import { PermissionGate } from '../../packages/tool-host/src/policy/gate.ts';
import { scan, scanText } from '../../scripts/check-telemetry.ts';
import { REPO_ROOT } from '../../scripts/lib/paths.ts';

describe('network off', () => {
  it("the CLI talks to the app folder's own engine until a server is set, so it opens no connection of its own", () => {
    // L.15 (2026-11-17): the release is local only; `local` is the folder's one engine, never a network URL.
    expect(DEFAULT_SETTINGS.server).toBe('local');
  });
});

describe('Bypass held by nobody', () => {
  it('a new gate starts in ask and refuses to switch to bypass', () => {
    const gate = new PermissionGate();
    expect(gate.mode).toBe('ask');
    expect(() => {
      gate.setMode('bypass');
    }).toThrow(/bypass mode is not enabled/);
    expect(gate.mode).toBe('ask');
  });

  it('the default permission mode is ask and bypass is never a stored setting', () => {
    expect(DEFAULT_SETTINGS.permissionMode).toBe('ask');
    expect(() => parseSetting('permissionMode', 'bypass')).toThrow();
  });

  it('the CLI refuses --permission-mode bypass without --allow-bypass', () => {
    expect(() => parseCliArgs(['--permission-mode', 'bypass'])).toThrow();
    const withFlag = parseCliArgs(['--permission-mode', 'bypass', '--allow-bypass']);
    expect(withFlag.kind === 'run' && withFlag.options.permissionMode).toBe('bypass');
    const plain = parseCliArgs([]);
    expect(plain.kind === 'run' && plain.options.allowBypass).toBe(false);
  });
});

describe('no telemetry', () => {
  it('the analytics capability is pinned off', () => {
    expect(CAPABILITIES.analytics.events).toBe(false);
  });

  it('nothing in the source names an analytics endpoint, vendor host or beacon', () => {
    expect(scan(REPO_ROOT)).toEqual([]);
  });

  it('negative control: the scan catches each kind when planted', () => {
    const planted = [
      "fetch('https://api.mixpanel.com/track')",
      "const u = '/v1/analytics/events';",
      'navigator.sendBeacon(url, body);',
      "import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';",
    ];
    for (const line of planted) {
      expect(scanText('x.js', line).length, line).toBeGreaterThan(0);
    }
    expect(scanText('x.js', "const a = '/api/code/projects';")).toEqual([]);
  });

  it('a planted file in a bundle directory is found by the dist scan', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cc-telemetry-'));
    try {
      mkdirSync(path.join(dir, 'assets'));
      writeFileSync(path.join(dir, 'assets', 'index.js'), 'fetch("/collect?x=1")');
      expect(scan(dir, '.').map((f) => f.rule)).toContain('analytics-endpoint');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
