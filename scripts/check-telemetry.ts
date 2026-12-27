/**
 * check-telemetry — Nothing is sent home (LEDGER AR.9). Two scans for the same finding, an analytics or
 * crash-report endpoint or vendor SDK host:
 *
 *  - the source (default; part of `pnpm check:static`): src/, packages/{cli,sdk,ui,chat-ui,memory,model-routing,agent-runtime,
 *    tool-host}/src, server/ and config/ (this file and the tests that name the patterns are skipped);
 *  - a built web bundle (`--dist <dir>`, after `vite build --mode web`): every text file in it.
 *
 * Usage: node scripts/check-telemetry.ts [--dist <dir>]
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from './lib/paths.ts';

export interface TelemetryRule {
  readonly id: string;
  readonly pattern: RegExp;
}

// Patterns are built from parts so this file never matches its own rules.
const host = (name: string): string => name.replace(/\./g, '\\.');

const VENDOR_HOSTS: readonly string[] = [
  'google-analytics.com',
  'googletagmanager.com',
  'segment.io',
  'segment.com',
  'mixpanel.com',
  'amplitude.com',
  'posthog.com',
  'plausible.io',
  'sentry.io',
  'datadoghq.com',
  'hotjar.com',
  'fullstory.com',
  'logrocket.com',
  'bugsnag.com',
  'rollbar.com',
  'clarity.ms',
  'heapanalytics.com',
  'newrelic.com',
  'nr-data.net',
  'statsig.com',
  'launchdarkly.com',
];

export const TELEMETRY_RULES: readonly TelemetryRule[] = [
  { id: 'vendor-host', pattern: new RegExp(`(?:${VENDOR_HOSTS.map(host).join('|')})`, 'i') },
  {
    id: 'analytics-endpoint',
    pattern: /['"`]\/(?:v\d+\/)?(?:analytics|telemetry|collect|beacon|track|metrics\/ingest)(?:[/?'"`])/,
  },
  { id: 'beacon-call', pattern: /\bnavigator\s*\.\s*sendBeacon\s*\(/ },
  { id: 'otel-exporter', pattern: /@opentelemetry\/exporter|OTEL_EXPORTER_OTLP/ },
];

export interface TelemetryFinding {
  readonly file: string;
  readonly rule: string;
  readonly line: number;
  readonly text: string;
}

/** Findings in one text; pure. */
export function scanText(file: string, text: string): TelemetryFinding[] {
  const found: TelemetryFinding[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    // Very long lines are a minified bundle: report a short window around the hit.
    for (const rule of TELEMETRY_RULES) {
      const match = rule.pattern.exec(line);
      if (match)
        found.push({
          file,
          rule: rule.id,
          line: i + 1,
          text: line.slice(Math.max(0, match.index - 30), match.index + 60).trim(),
        });
    }
  }
  return found;
}

const TEXT_EXT = new Set(['.js', '.mjs', '.cjs', '.css', '.html', '.json', '.ts', '.tsx', '.txt', '.map']);
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'target', 'test', 'tests', '__tests__']);
const SKIP_SUFFIX = ['.test.ts', '.test.tsx', '.browser.test.tsx', '.d.ts'];

function walk(dir: string, out: string[], skipTests: boolean): void {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const info = statSync(full);
    if (info.isDirectory()) {
      if (skipTests && SKIP_DIRS.has(name)) continue;
      walk(full, out, skipTests);
    } else if (TEXT_EXT.has(path.extname(name)) && !(skipTests && SKIP_SUFFIX.some((s) => name.endsWith(s)))) {
      out.push(full);
    }
  }
}

export const SOURCE_ROOTS: readonly string[] = [
  'src',
  'server',
  'config',
  'packages/cli/src',
  'packages/sdk/src',
  'packages/ui/src',
  'packages/chat-ui/src',
  'packages/memory/src',
  'packages/model-routing/src',
  'packages/agent-runtime/src',
  'packages/tool-host/src',
];

/** Scans the source roots (relative to `root`) or, with `dist`, a built bundle. */
export function scan(root: string, dist?: string): TelemetryFinding[] {
  const files: string[] = [];
  if (dist) walk(path.resolve(root, dist), files, false);
  else
    for (const r of SOURCE_ROOTS) {
      const dir = path.join(root, r);
      try {
        walk(dir, files, true);
      } catch {
        /* a package not present in this checkout */
      }
    }
  const findings: TelemetryFinding[] = [];
  for (const file of files) {
    if (statSync(file).size > 8 * 1024 * 1024) continue;
    findings.push(...scanText(path.relative(root, file), readFileSync(file, 'utf8')));
  }
  return findings;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const { values } = parseArgs({ options: { dist: { type: 'string' } } });
  const findings = scan(REPO_ROOT, values.dist);
  for (const f of findings) console.error(`${f.file}:${String(f.line)} [${f.rule}] ${f.text}`);
  if (findings.length > 0) {
    console.error(
      `check-telemetry: ${String(findings.length)} finding(s). This product has no telemetry (LEDGER AR.9).`,
    );
    process.exit(1);
  }
  console.log(`check-telemetry: clean (${values.dist ? `bundle ${values.dist}` : 'source'}).`);
}
