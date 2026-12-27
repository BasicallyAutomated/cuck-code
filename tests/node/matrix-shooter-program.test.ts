/**
 * The worker-side shooter program (A4.5, server/features/test-matrices/shooter-program.ts) as the hub ships it: the
 * stringified script run as its own Node process, with stand-in browsers (shell scripts in a Playwright-shaped folder
 * that answer `--version` and write a PNG where `--screenshot` says). The real browsers in a real sandbox are
 * verify-test-matrices' workers leg.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  encodeOrder,
  parseReport,
  REPORT_MARKER,
  shooterMain,
  shooterScript,
  type ShootOrder,
} from '../../server/features/test-matrices/shooter-program.ts';

/** A 1×1 PNG. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

let work: string;
let browsers: string;

/** A stand-in browser: `--version` says `name`; `--screenshot=<file>` / `--screenshot <file>` writes the PNG there. */
const standIn = (name: string): string => `#!/bin/sh
for a in "$@"; do
  case "$a" in
    --version) echo "${name}"; exit 0 ;;
    --screenshot=*) printf '%s' '${PNG.toString('base64')}' | base64 -d > "\${a#--screenshot=}"; exit 0 ;;
  esac
done
prev=""
for a in "$@"; do
  if [ "$prev" = "--screenshot" ]; then printf '%s' '${PNG.toString('base64')}' | base64 -d > "$a"; exit 0; fi
  prev="$a"
done
exit 1
`;

const order = (overrides: Partial<ShootOrder> = {}): ShootOrder => ({
  kind: 'shoot',
  lane: 'matrix-abc',
  page: 'index.html',
  browser: 'chromium',
  width: 800,
  height: 500,
  settleMs: 0,
  out: '.matrix-abc/shot-1.png',
  headers: { 'content-security-policy': 'sandbox allow-scripts' },
  ...overrides,
});

function shooter(argument: string) {
  const ran = spawnSync(process.execPath, [path.join(work, 'shoot.cjs'), argument], {
    cwd: work,
    encoding: 'utf8',
    env: { PATH: process.env['PATH'] ?? '', HOME: work, PLAYWRIGHT_BROWSERS_PATH: browsers },
    timeout: 60_000,
  });
  return { status: ran.status, report: parseReport(ran.stdout) };
}

beforeAll(async () => {
  work = await mkdtemp(path.join(tmpdir(), 'matrix-shooter-'));
  browsers = await mkdtemp(path.join(tmpdir(), 'matrix-browsers-'));
  const shell = path.join(browsers, 'chromium_headless_shell-1200', 'chrome-headless-shell-linux64');
  const firefox = path.join(browsers, 'firefox-1500', 'firefox');
  await mkdir(shell, { recursive: true });
  await mkdir(firefox, { recursive: true });
  await writeFile(path.join(shell, 'chrome-headless-shell'), standIn('Stand-in Chrome 1'));
  await writeFile(path.join(firefox, 'firefox'), standIn('Stand-in Firefox 2'));
  await chmod(path.join(shell, 'chrome-headless-shell'), 0o755);
  await chmod(path.join(firefox, 'firefox'), 0o755);
  await mkdir(path.join(work, '.data', 'lanes', 'matrix-abc'), { recursive: true });
  await writeFile(path.join(work, '.data', 'lanes', 'matrix-abc', 'index.html'), '<!doctype html><p>hi</p>');
  await writeFile(path.join(work, 'shoot.cjs'), shooterScript());
});
afterAll(async () => {
  await rm(work, { recursive: true, force: true });
  await rm(browsers, { recursive: true, force: true });
});

describe('the worker-side shooter program', () => {
  it('carries its own copy of the report marker (it is shipped as source, with no module around it)', () => {
    expect(shooterMain.toString()).toContain(REPORT_MARKER);
  });

  it('lists the browsers it finds, headless shell first', () => {
    const { status, report } = shooter(encodeOrder({ kind: 'list' }));
    expect(status).toBe(0);
    expect(report).toEqual({
      ok: true,
      kind: 'list',
      browsers: [
        { name: 'chromium', version: 'Stand-in Chrome 1' },
        { name: 'firefox', version: 'Stand-in Firefox 2' },
      ],
    });
  });

  it('shoots into the synced copy found by its lane folder, and reports the picture’s size and SHA-256', async () => {
    for (const browser of ['chromium', 'firefox'] as const) {
      const { status, report } = shooter(encodeOrder(order({ browser, out: `.matrix-abc/${browser}.png` })));
      expect(status, JSON.stringify(report)).toBe(0);
      const png = await readFile(path.join(work, '.matrix-abc', `${browser}.png`));
      expect(report).toMatchObject({
        ok: true,
        kind: 'shoot',
        browser,
        width: 1,
        height: 1,
        bytes: png.length,
        sha256: createHash('sha256').update(png).digest('hex'),
      });
    }
  });

  it('refuses what it cannot or may not do, saying why', () => {
    expect(shooter('not-an-order').report).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/not readable/) as string,
    });
    expect(shooter(encodeOrder(order({ browser: 'webkit' }))).report).toMatchObject({ ok: false });
    expect(shooter(encodeOrder(order({ lane: 'matrix-other' }))).report).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/synced copy/) as string,
    });
    expect(shooter(encodeOrder(order({ lane: '../escape' }))).report).toMatchObject({ ok: false });
    expect(shooter(encodeOrder(order({ out: '../outside.png' }))).report).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/not here/) as string,
    });
  });

  it('reads only its own marked line as the report', () => {
    expect(parseReport(`noise\n${REPORT_MARKER}{"ok":false,"reason":"x"}\n`)).toEqual({ ok: false, reason: 'x' });
    expect(parseReport('no report here')).toBeNull();
    expect(parseReport(`${REPORT_MARKER}not json`)).toBeNull();
  });
});
