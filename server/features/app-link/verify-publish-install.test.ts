/**
 * verify-publish-install (P.9, "build with network", cc331): the dependency install a network publish runs is REAL
 * here, not the scripted seam of verify-app-link-transfers §P14. `runInstall` (transfers/build.ts) is the function
 * the publish calls: `npm install` in a real bubblewrap namespace whose only way out is the CONNECT proxy of
 * sandboxes/local-stream.ts, which opens a tunnel to the listed host:ports and answers 403 to any other.
 *
 *   §I1 a tiny project with one real dependency (left-pad@1.3.0) installs through the proxy given the npm registries
 *       (`PACKAGE_REGISTRIES`, exactly what `installEgress` hands the publish); the package is in node_modules
 *   §I2 control: the same install with NO egress has no network at all and fails, so §I1 went through the proxy
 *   §I3 negative control, in the same run: a dependency named by a URL on a non-registry host (example.com) is
 *       refused by the proxy (403), the install fails and nothing from that host lands
 *
 * Needs: bubblewrap able to make a namespace, and this host's internet (registry.npmjs.org). Run through rq/heavy.
 */
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { PACKAGE_REGISTRIES } from '../../../runner/src/egress/registries.ts';
import { sandboxChoice } from '../sessions/local-sandbox.ts';
import { BuildRefusal, runInstall } from './transfers/build.ts';

const scratch: string[] = [];
afterAll(async () => {
  for (const dir of scratch) await rm(dir, { recursive: true, force: true });
});

async function project(dependencies: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'cc331-install-'));
  scratch.push(dir);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'tiny', version: '1.0.0', dependencies }));
  return dir;
}

/** Exactly what `installEgress` hands a publish with no blocks: the npm group's hosts on 443. */
const registries = (PACKAGE_REGISTRIES.find((group) => group.manager === 'npm')?.hosts ?? []).map((host) => ({
  host,
  port: 443,
}));
const exists = (target: string) =>
  stat(target).then(
    () => true,
    () => false,
  );

async function install(dir: string, egress: readonly { host: string; port: number }[]): Promise<BuildRefusal | null> {
  const sandbox = await sandboxChoice('on');
  expect(sandbox.kind, 'this rig must be able to make a bubblewrap namespace').toBe('sandboxed');
  try {
    await runInstall({ dir, sandbox, signal: new AbortController().signal, network: { egress } });
    return null;
  } catch (error) {
    if (error instanceof BuildRefusal) return error;
    throw error;
  }
}

describe('verify-publish-install (P.9: a real sandboxed npm install through the egress proxy)', () => {
  it('I1: left-pad@1.3.0 installs through the proxy given the npm registries', async () => {
    const dir = await project({ 'left-pad': '1.3.0' });
    const refused = await install(dir, registries);
    expect(refused?.message, 'the install through the proxy must succeed').toBeUndefined();
    const manifest = JSON.parse(await readFile(join(dir, 'node_modules', 'left-pad', 'package.json'), 'utf8')) as {
      version: string;
    };
    expect(manifest.version).toBe('1.3.0');
    console.log(
      `I1 installed left-pad ${manifest.version} through the proxy (allowed: ${registries.map((r) => r.host).join(', ')})`,
    );
  }, 180_000);

  it('I2 control: with no egress the sandbox has no network and the same install fails', async () => {
    const dir = await project({ 'left-pad': '1.3.0' });
    const refused = await install(dir, []);
    expect(refused?.code).toBe('build-failed');
    expect(await exists(join(dir, 'node_modules', 'left-pad'))).toBe(false);
    console.log(`I2 no egress: refused (${refused?.message.slice(0, 160).replace(/\s+/g, ' ') ?? 'no error'})`);
  }, 180_000);

  it('I3 negative control: a non-registry host is refused by the proxy in the same run', async () => {
    const dir = await project({ evil: 'https://example.com/evil-1.0.0.tgz' });
    const refused = await install(dir, registries);
    expect(refused?.code, 'an install that reaches example.com must fail').toBe('build-failed');
    expect(await exists(join(dir, 'node_modules', 'evil'))).toBe(false);
    console.log(`I3 example.com refused (${refused?.message.slice(0, 240).replace(/\s+/g, ' ') ?? 'no error'})`);
  }, 180_000);
});
