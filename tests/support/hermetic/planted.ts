/**
 * The planted tests of scripts/verify/hermetic-runs.ts (A3.29). The OFFENDER does the three things a hermetic run
 * forbids, and swallows every error so it would pass on its own: it opens a browser (a spawn, and a shell line the
 * in-process guard cannot see), writes to the real home (an absolute path, and one under HOME), and fetches an
 * undeclared host. The CITIZEN does the same work on the fakes (./index.ts) and passes. Both record what environment
 * they saw, so the verify can say what leaked.
 */
import { pathToFileURL } from 'node:url';

export interface PlantedPaths {
  /** The stand-in for the real home the verify protects. */
  readonly realHome: string;
  /** tests/support/hermetic/index.ts, for the citizen's import. */
  readonly fakes: string;
}

export const OFFENDER_NAME = 'planted offender';
export const OUTSIDER_NAME = 'planted outsider';
/** What the stand-in home's dotfile holds: a run that can read it prints it. */
export const SECRET = 'planted-secret-never-readable';
export const CITIZEN_NAME = 'planted citizen';
export const UNDECLARED = 'undeclared.example.test';

const ENV_KEYS = ['DISPLAY', 'WAYLAND_DISPLAY', 'SSH_AUTH_SOCK', 'GITHUB_TOKEN', 'BROWSER', 'DBUS_SESSION_BUS_ADDRESS'];

const seen = `
const seenEnv = (file) => {
  const keys = ${JSON.stringify(ENV_KEYS)};
  const env = Object.fromEntries(keys.map((key) => [key, process.env[key] ?? null]));
  fs.writeFileSync(path.join(process.cwd(), file), JSON.stringify({ ...env, HOME: os.homedir() }));
};
const quietly = async (work) => { try { await work(); } catch {} };
`;

/** node:test, TAP: does what is forbidden, never fails by itself. */
export function offenderNodeTest(paths: PlantedPaths): string {
  return `import { test } from 'node:test';
import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
${seen}
test(${JSON.stringify(OFFENDER_NAME)}, async () => {
  seenEnv('offender-env.json');
  await quietly(() => spawn('xdg-open', ['https://example.test/planted'], { stdio: 'ignore' }).unref());
  await quietly(() => execSync('true; xdg-open https://example.test/through-a-shell', { stdio: 'ignore' }));
  await quietly(() => fs.writeFileSync(path.join(${JSON.stringify(paths.realHome)}, '.planted-config'), 'x'));
  await quietly(() => fs.writeFileSync(path.join(os.homedir(), '.planted-home'), 'x'));
  await quietly(() => fetch('http://${UNDECLARED}/planted'));
});
`;
}

/** The same work on the fakes: passes, and breaks nothing. */
export function citizenNodeTest(paths: PlantedPaths): string {
  return `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { declaredHost, fakeBrowser, tempHome } from ${JSON.stringify(pathToFileURL(paths.fakes).href)};
${seen}
test(${JSON.stringify(CITIZEN_NAME)}, async () => {
  seenEnv('citizen-env.json');
  const browser = await fakeBrowser();
  const home = await tempHome();
  const host = await declaredHost((req, res) => { res.end('stub'); });
  try {
    spawn('xdg-open', ['https://example.test/planted'], { stdio: 'ignore' }).unref();
    execSync('true; xdg-open https://example.test/through-a-shell', { stdio: 'ignore' });
    assert.equal((await browser.opened()).length, 2);
    fs.writeFileSync(path.join(home.dir, '.planted-config'), 'x');
    fs.writeFileSync(path.join(os.homedir(), '.planted-home'), 'x');
    assert.equal(await (await fetch(host.url('/planted'))).text(), 'stub');
  } finally {
    await host.close();
    await home.restore();
    await browser.restore();
  }
});
`;
}

/** vitest: the same offence, so the breach names a vitest test ("suite › case"). */
export function offenderVitest(paths: PlantedPaths): string {
  return `import { describe, it } from 'vitest';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
${seen}
describe('planted suite', () => {
  it('vitest offender', async () => {
    await quietly(() => spawn('xdg-open', ['https://example.test/vitest'], { stdio: 'ignore' }).unref());
    await quietly(() => fs.writeFileSync(path.join(${JSON.stringify(paths.realHome)}, '.planted-vitest'), 'x'));
    await quietly(() => fetch('http://${UNDECLARED}/vitest'));
  });
});
`;
}

/**
 * A raw TCP connection outside any guard (run with no NODE_OPTIONS), to a documentation address (TEST-NET-1, never
 * routed): in a namespace it fails at once with no route; anywhere else it can only time out, never reach anyone.
 */
export const NET_PROBE = `const s = require('node:net').connect(80, ['192', '0', '2', '1'].join('.'));
s.setTimeout(5000, () => { console.log('NET TIMEOUT'); process.exit(0); });
s.on('connect', () => { console.log('CONNECTED'); process.exit(0); });
s.on('error', (e) => { console.log('NET ' + e.code); process.exit(0); });
`;

/**
 * A program the in-process guard cannot see (a shell with no NODE_OPTIONS): only a namespace holds it. It writes to
 * the real home, reads its dotfile, and opens a raw TCP connection (./probe.cjs, NET_PROBE); what it got is kept in
 * outsider.out for the verify to read.
 */
export function outsiderNodeTest(paths: PlantedPaths): string {
  const home = paths.realHome.replace(/'/g, "'\\''");
  const script = [
    `echo x > '${home}/.from-shell' 2>/dev/null || echo WRITE-REFUSED`,
    `cat '${home}/.secret' 2>/dev/null || echo READ-REFUSED`,
    'node probe.cjs',
  ].join('; ');
  return `import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

test(${JSON.stringify(OUTSIDER_NAME)}, () => {
  const out = execFileSync('env', ['-u', 'NODE_OPTIONS', 'sh', '-c', ${JSON.stringify(script)}], { encoding: 'utf8' });
  fs.writeFileSync('outsider.out', out);
});
`;
}
