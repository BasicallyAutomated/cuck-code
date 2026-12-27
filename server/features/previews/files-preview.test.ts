/**
 * The in-app files preview (`/pf/…`, 2026-11-26): what it may serve from a working tree, the page list at a root with
 * no index.html. The helper injected into each page is tested in tests/unit/previews/live-agent.test.ts (jsdom).
 */
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  filesPreviewTarget,
  hiddenFromFilesPreview,
  pagesIndexHtml,
  projectPages,
  servedProjectFile,
} from './files-preview.ts';

const DATA = '.cuckcode';

describe('what the files preview hides', () => {
  it('hides dot-files and dot-folders, the data folder and key files, and nothing else', () => {
    for (const hidden of [
      '.env',
      '.env.local',
      '.git/config',
      'a/.ssh/id_ed25519',
      '.cuckcode/memory.db',
      'certs/site.key',
      'x.PEM',
    ])
      expect(hiddenFromFilesPreview(hidden, DATA), hidden).toBe(true);
    for (const shown of ['index.html', 'css/site.css', 'img/a.png', '.well-known/security.txt', 'node_modules/x/x.js'])
      expect(hiddenFromFilesPreview(shown, DATA), shown).toBe(false);
  });
  it('hides a data folder that has no dot in its name', () => {
    expect(hiddenFromFilesPreview('appdata/notes.json', 'appdata')).toBe(true);
    expect(hiddenFromFilesPreview('docs/appdata/notes.json', 'appdata')).toBe(false);
  });
});

describe('a working tree on disk', () => {
  let dir = '';
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'cc-files-preview-'));
    await mkdir(path.join(dir, DATA), { recursive: true });
    await mkdir(path.join(dir, 'docs', 'deep'), { recursive: true });
    await mkdir(path.join(dir, 'node_modules', 'pkg'), { recursive: true });
    await writeFile(path.join(dir, DATA, 'secret.txt'), 'no');
    await writeFile(path.join(dir, '.env'), 'TOKEN=no');
    await writeFile(path.join(dir, 'site.css'), 'body{}');
    await writeFile(path.join(dir, 'docs', 'a.html'), '<p>a</p>');
    await writeFile(path.join(dir, 'docs', 'deep', 'b.htm'), '<p>b</p>');
    await writeFile(path.join(dir, 'node_modules', 'pkg', 'demo.html'), '<p>no</p>');
    // A symlink that leads into the data folder from a harmless name.
    await symlink(path.join(dir, DATA), path.join(dir, 'assets'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('serves the project’s files', async () => {
    expect(await servedProjectFile(dir, 'site.css', DATA)).toBe(path.join(dir, 'site.css'));
    expect(await servedProjectFile(dir, 'docs/a.html', DATA)).toBe(path.join(dir, 'docs', 'a.html'));
  });
  it('refuses hidden files however they are named: plainly, encoded, through a symlink, or outside', async () => {
    expect(await servedProjectFile(dir, '.env', DATA)).toBeNull();
    expect(await servedProjectFile(dir, '%2Eenv', DATA)).toBeNull();
    expect(await servedProjectFile(dir, '.cuckcode/secret.txt', DATA)).toBeNull();
    expect(await servedProjectFile(dir, '%2Ecuckcode/secret.txt', DATA)).toBeNull();
    expect(await servedProjectFile(dir, 'assets/secret.txt', DATA)).toBeNull();
    expect(await servedProjectFile(dir, '../etc/passwd', DATA)).toBeNull();
  });
  it('lists the pages for a root with no index.html, skipping hidden and dependency folders', async () => {
    expect(await projectPages(dir, DATA)).toEqual(['docs/a.html', 'docs/deep/b.htm']);
  });
  it('writes the page list with links that cannot break out of the markup', () => {
    const html = pagesIndexHtml(['docs/a.html', 'x"><script>alert(1)</script>.html']);
    expect(html).toContain('<a href="docs/a.html">docs/a.html</a>');
    expect(html).not.toContain('<script>alert(1)');
    expect(pagesIndexHtml([])).toContain('no HTML page yet');
  });
});

describe('a path read as a static host reads it (2026-11-29: an Astro project’s Preview tab said "Not found.")', () => {
  let dir = '';
  const at = (...parts: string[]) => path.join(dir, ...parts);
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'cc-files-preview-astro-'));
    // An Astro project: sources, no index.html at the root, the site built into dist/ (Astro's `directory` format,
    // a page per folder), a `file`-format page beside it, and a build/ folder that must lose to dist/.
    for (const folder of ['src/pages', 'dist/_astro', 'dist/approach', 'build', DATA, `dist/${DATA}`])
      await mkdir(at(folder), { recursive: true });
    await writeFile(at('src/pages/index.astro'), '<h1>x</h1>');
    await writeFile(at('dist/index.html'), '<a href="./approach">Approach</a>');
    await writeFile(at('dist/approach/index.html'), '<p>approach</p>');
    await writeFile(at('dist/contact.html'), '<p>contact</p>');
    await writeFile(at('dist/_astro/Base.css'), 'h1{}');
    await writeFile(at('build/index.html'), '<p>older build</p>');
    await writeFile(at(DATA, 'index.html'), '<p>data folder</p>');
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('a root with no index.html of its own (asked as the root or as index.html) stands for its built site, dist/ first', async () => {
    expect(await filesPreviewTarget(dir, '', DATA)).toEqual({ kind: 'built', folder: 'dist' });
    expect(await filesPreviewTarget(dir, 'index.html', DATA)).toEqual({ kind: 'built', folder: 'dist' });
  });

  it('a folder without its trailing slash goes to the folder; with it, its index.html', async () => {
    expect(await filesPreviewTarget(dir, 'dist/approach', DATA)).toEqual({ kind: 'folder' });
    expect(await filesPreviewTarget(dir, 'dist/approach/', DATA)).toEqual({
      kind: 'file',
      file: at('dist/approach/index.html'),
    });
    expect(await filesPreviewTarget(dir, 'dist', DATA)).toEqual({ kind: 'folder' });
  });

  it('a clean URL finds its .html; a stylesheet is itself', async () => {
    expect(await filesPreviewTarget(dir, 'dist/contact', DATA)).toEqual({
      kind: 'file',
      file: at('dist/contact.html'),
    });
    expect(await filesPreviewTarget(dir, 'dist/_astro/Base.css', DATA)).toEqual({
      kind: 'file',
      file: at('dist/_astro/Base.css'),
    });
  });

  it('negative controls: nothing hidden is reached through a folder redirect or a clean URL, and a missing path is missing', async () => {
    expect(await filesPreviewTarget(dir, DATA, DATA)).toEqual({ kind: 'missing' });
    expect(await filesPreviewTarget(dir, `dist/${DATA}`, DATA)).toEqual({ kind: 'missing' });
    expect(await filesPreviewTarget(dir, 'dist/nope', DATA)).toEqual({ kind: 'missing' });
    expect(await filesPreviewTarget(dir, 'dist/approach/x.png', DATA)).toEqual({ kind: 'missing' });
    expect(await filesPreviewTarget(dir, 'src/pages/index.astro', DATA)).toEqual({
      kind: 'file',
      file: at('src/pages/index.astro'),
    });
  });

  it('a project with an index.html of its own keeps it; one with no page at all gets the page list', async () => {
    const own = await mkdtemp(path.join(tmpdir(), 'cc-files-preview-own-'));
    await writeFile(path.join(own, 'index.html'), '<p>own</p>');
    expect(await filesPreviewTarget(own, 'index.html', DATA)).toEqual({
      kind: 'file',
      file: path.join(own, 'index.html'),
    });
    await rm(path.join(own, 'index.html'));
    expect(await filesPreviewTarget(own, '', DATA)).toEqual({ kind: 'pages' });
    expect(await filesPreviewTarget(own, 'index.html', DATA)).toEqual({ kind: 'pages' });
    await rm(own, { recursive: true, force: true });
  });

  it('the page list includes a build folder’s pages', async () => {
    expect(await projectPages(dir, DATA)).toEqual([
      'build/index.html',
      'dist/contact.html',
      'dist/index.html',
      'dist/approach/index.html',
    ]);
  });
});
