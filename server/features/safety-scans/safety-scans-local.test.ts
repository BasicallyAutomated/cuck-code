/**
 * Safety scans in LOCAL mode (SQLite, the app's one person, L.7), through the real routes and real files: the offline
 * advisory database imported into SQLite, the policy the person sets, a manual scan of a project's working copy that
 * finds a planted secret and a vulnerable dependency (never the secret's text), and the scans listed afterwards.
 * Commits are not gated in local mode (server/features/lanes/workspace.ts); the import gate is ../imports'.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, SafetyScan, SafetyScansPage } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { folderOfProject } from '../project-folders/folder.ts';
import { importOsvDir } from './advisories.ts';
import { DEFAULT_POLICY } from './policy.ts';

const TOKEN = randomBytes(24).toString('hex');
const PLANTED_KEY = ['AKIA', 'QZ7XK2M9', 'TR4WB8YN'].join('');
const OSV = {
  id: 'GHSA-test-crit-0001',
  summary: 'Remote code execution in vuln-pkg',
  database_specific: { severity: 'CRITICAL' },
  affected: [
    {
      package: { ecosystem: 'npm', name: 'vuln-pkg' },
      ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '2.0.0' }] }],
    },
  ],
};

describe('safety scans (local mode, sqlite)', () => {
  let t: TestServer;
  let work: string;
  let project: CodeProject;
  let dir = '';
  const call = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });

  beforeAll(async () => {
    work = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-safety-local-')));
    t = await testServer({ PROJECTS_ROOT: path.join(work, 'projects'), LOCAL_TOKEN: TOKEN }, undefined);
    const made = await call('POST', '/v1/code/projects', { name: 'shop', source: { kind: 'empty' } });
    expect(made.statusCode, made.body).toBe(200);
    project = made.json<CodeProject>();
    dir = (await folderOfProject(t.built.services, project.id)) ?? '';
    const osv = path.join(work, 'osv');
    await mkdir(osv);
    await writeFile(path.join(osv, `${OSV.id}.json`), JSON.stringify(OSV));
    expect(await importOsvDir(t.handle.db, osv, t.now())).toBe(1);
  }, 60_000);

  afterAll(async () => {
    await t.close();
    await rm(work, { recursive: true, force: true });
  });

  it('NEGATIVE CONTROL: a clean working copy passes a manual scan', async () => {
    await mkdir(path.join(dir, 'src'), { recursive: true });
    await writeFile(path.join(dir, 'src', 'index.ts'), 'export const ok = true;\n');
    const scanned = await call('POST', `/v1/governance/safety/projects/${project.id}/scan`);
    expect(scanned.statusCode, scanned.body).toBe(200);
    expect(scanned.json<SafetyScan>()).toMatchObject({ trigger: 'manual', verdict: 'pass', findings: [] });
  });

  it('finds a planted secret and a vulnerable dependency, never the secret’s text, and blocks per the policy', async () => {
    await writeFile(path.join(dir, 'src', 'config.ts'), `// config\nexport const key = '${PLANTED_KEY}';\n`);
    await writeFile(
      path.join(dir, 'package-lock.json'),
      JSON.stringify({
        name: 'fixture',
        lockfileVersion: 3,
        packages: { '': { name: 'fixture' }, 'node_modules/vuln-pkg': { version: '1.9.3', license: 'MIT' } },
      }),
    );
    const policy = await call('PUT', '/v1/governance/safety/policy', { ...DEFAULT_POLICY, secrets: 'block' });
    expect(policy.statusCode, policy.body).toBe(200);
    expect(policy.json<SafetyScansPage>().policy.secrets).toBe('block');
    const scanned = await call('POST', `/v1/governance/safety/projects/${project.id}/scan`);
    expect(scanned.statusCode, scanned.body).toBe(200);
    const scan = scanned.json<SafetyScan>();
    expect(scan.verdict).toBe('block');
    expect(scan.findings).toEqual(
      expect.arrayContaining([
        { kind: 'secret', action: 'block', file: 'src/config.ts', line: 2, rule: 'aws-access-key' },
        expect.objectContaining({ kind: 'advisory', packageName: 'vuln-pkg', version: '1.9.3', action: 'block' }),
      ]),
    );
    expect(scanned.body).not.toContain(PLANTED_KEY);
    expect(scan.advisoryDbAt).not.toBeNull();
  });

  it('lists the scans, newest first, with the policy and the advisory database', async () => {
    const page = await call('GET', '/v1/governance/safety');
    expect(page.statusCode, page.body).toBe(200);
    const body = page.json<SafetyScansPage>();
    expect(body.scans.map((scan) => scan.verdict)).toEqual(['block', 'pass']);
    expect(body.policy.secrets).toBe('block');
    expect(body.advisoryDbAt).not.toBeNull();
    expect(page.body).not.toContain(PLANTED_KEY);
  });
});
