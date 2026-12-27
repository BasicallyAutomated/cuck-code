/**
 * A monorepo's preview (backlog preview-dev-server-gap, 2026-12-07): its root has no index.html and no built site, and
 * the editor's Preview tab listed whatever nested .html files it found (a package's demo page, a coverage report)
 * while `open_preview` said no preview was set up. A project with a dev script is now read as one: the Preview tab
 * offers that dev server, and `open_preview` sets it up as the live preview (through ./processes.ts on wake).
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { devServerOf } from './dev-server.ts';
import { devServerHtml, filesPreviewTarget } from './files-preview.ts';
import { previewsOf } from './module.ts';

const DATA = '.cuckcode';

async function tree(files: Readonly<Record<string, string>>): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'cc-dev-server-'));
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), text);
  }
  return dir;
}

const pkg = (scripts: Record<string, string>): string => JSON.stringify({ name: 'x', scripts });

describe('a project with a dev script, in the files preview', () => {
  const made: string[] = [];
  const make = async (files: Readonly<Record<string, string>>) => {
    const dir = await tree(files);
    made.push(dir);
    return dir;
  };
  afterAll(async () => {
    for (const dir of made) await rm(dir, { recursive: true, force: true });
  });

  it('a pnpm monorepo: the web app’s dev server is offered, not the nested pages', async () => {
    const dir = await make({
      'package.json': pkg({ dev: 'turbo run dev', build: 'turbo run build' }),
      'pnpm-lock.yaml': '',
      'apps/api/package.json': pkg({ dev: 'tsx watch src/main.ts' }),
      'apps/web/package.json': pkg({ dev: 'vite', build: 'vite build' }),
      'apps/web/index.html': '<script type="module" src="/src/main.ts"></script>',
      'packages/ui/demo.html': '<p>demo</p>',
    });
    const target = await filesPreviewTarget(dir, '', DATA);
    expect(target).toEqual({
      kind: 'dev',
      server: {
        folder: 'apps/web',
        source: 'apps/web/package.json',
        script: 'vite',
        command: ['pnpm', '--dir', 'apps/web', 'run', 'dev'],
        port: 5173,
      },
    });
    if (target.kind !== 'dev') return;
    const html = devServerHtml(target.server);
    expect(html).toContain('pnpm --dir apps/web run dev');
    expect(html).toContain('5173');
    expect(html).not.toContain('demo.html');
  });

  it('a root dev script that is the app itself runs at the root; an explicit port is kept', async () => {
    const dir = await make({ 'package.json': pkg({ dev: 'next dev -p 4000' }), 'public/x.html': '<p>x</p>' });
    expect(await devServerOf(dir, DATA)).toEqual({
      folder: '.',
      source: 'package.json',
      script: 'next dev -p 4000',
      command: ['npm', 'run', 'dev'],
      port: 4000,
    });
  });

  it('negative controls: a static site keeps its own page and its built site; no dev script keeps the page list', async () => {
    const own = await make({ 'package.json': pkg({ dev: 'vite' }), 'index.html': '<p>own</p>' });
    expect(await filesPreviewTarget(own, '', DATA)).toEqual({ kind: 'file', file: path.join(own, 'index.html') });
    const built = await make({ 'package.json': pkg({ dev: 'astro dev' }), 'dist/index.html': '<p>built</p>' });
    expect(await filesPreviewTarget(built, '', DATA)).toEqual({ kind: 'built', folder: 'dist' });
    const none = await make({ 'package.json': pkg({ build: 'tsc' }), 'docs/a.html': '<p>a</p>' });
    expect(await filesPreviewTarget(none, '', DATA)).toEqual({ kind: 'pages' });
    // Dependencies and hidden folders are never read for a dev script.
    const hidden = await make({
      'node_modules/vite/package.json': pkg({ dev: 'vite' }),
      '.cuckcode/package.json': pkg({ dev: 'vite' }),
    });
    expect(await devServerOf(hidden, DATA)).toBeNull();
  });
});

describe('open_preview on a project with a dev script and no live preview', () => {
  let t: TestServer;
  let projectId = '';

  beforeAll(async () => {
    t = await testServer();
    const created = await t.request('POST', '/v1/code/projects', { body: { name: 'Mono', source: { kind: 'empty' } } });
    expect(created.statusCode, created.body).toBe(200);
    projectId = created.json<{ id: string }>().id;
    const principal = await localPrincipal(t.handle.db, new Date());
    const project = await openForCode(t.handle.db, t.built.services, principal, projectId, 'read');
    await mkdir(path.join(project.dir, 'apps', 'site'), { recursive: true });
    await writeFile(path.join(project.dir, 'package.json'), pkg({ dev: 'pnpm -r dev' }));
    await writeFile(path.join(project.dir, 'pnpm-lock.yaml'), '');
    await writeFile(path.join(project.dir, 'apps', 'site', 'package.json'), pkg({ dev: 'astro dev' }));
  });
  afterAll(async () => {
    await t.close();
  });

  it('sets the dev server up as the live preview, once (a preview already set up is left alone)', async () => {
    const previews = previewsOf(t.built.services);
    if (previews === undefined) throw new Error('the previews module did not start');
    const principal = await localPrincipal(t.handle.db, new Date());
    expect(await previews.liveOf(projectId)).toBeNull();
    const setUp = await previews.setUpDevServer(t.handle.db, principal, projectId);
    expect(setUp?.command).toEqual(['pnpm', '--dir', 'apps/site', 'run', 'dev']);
    const live = await previews.liveOf(projectId);
    expect(live?.port).toBe(4321);
    expect(live?.command).toEqual(['pnpm', '--dir', 'apps/site', 'run', 'dev']);
    expect(await previews.setUpDevServer(t.handle.db, principal, projectId)).toBeNull();
  });
});
