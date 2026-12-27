/** A2.15: an image reaches the model as an image block; an .ipynb cell edit round-trips everything else untouched. */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { done } from '@cuckcode/agent-runtime/testing';
import { rig, type Rig } from './harness.ts';

const live: Rig[] = [];
afterEach(async () => {
  await Promise.all(live.splice(0).map((r) => r.cleanup()));
});

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAYAAACZgbYnAAAAD0lEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
);

const NOTEBOOK = {
  cells: [
    { cell_type: 'markdown', metadata: {}, source: ['# Title\n', 'text'] },
    {
      cell_type: 'code',
      metadata: { tags: ['keep'] },
      execution_count: 3,
      outputs: [
        { output_type: 'stream', name: 'stdout', text: ['hello\n'] },
        { output_type: 'display_data', data: { 'image/png': 'AAAA', 'text/plain': ['<Figure>'] }, metadata: {} },
      ],
      source: ['print("hello")'],
    },
    { cell_type: 'code', metadata: {}, execution_count: 4, outputs: [], source: ['x = 1\n', 'x'] },
  ],
  metadata: { kernelspec: { name: 'python3', display_name: 'Python 3' }, custom: { a: [1, 2] } },
  nbformat: 4,
  nbformat_minor: 4,
};

describe('A2.15 images and notebooks', () => {
  it('read_image gives the model the picture itself, not base64 in the result text', async () => {
    const r = await rig({
      replies: [
        [{ type: 'tool_use', id: 'i1', name: 'read_image', input: { path: 'pic.png' } }, done('tool_use')],
        [done('end_turn')],
      ],
    });
    live.push(r);
    await (await import('node:fs/promises')).writeFile(path.join(r.root, 'pic.png'), PNG);
    const s = await r.session();
    await r.runtime.runTurn(s.id, 'look', r.io, new AbortController().signal);
    const last = r.model.requests[1]?.messages.at(-1)?.content ?? [];
    expect(last[0]).toMatchObject({ type: 'tool_result', isError: false });
    expect(JSON.stringify(last[0])).not.toContain(PNG.toString('base64'));
    expect(JSON.parse((last[0] as { content: string }).content)).toMatchObject({
      mediaType: 'image/png',
      width: 1,
      height: 2,
    });
    expect(last[1]).toEqual({ type: 'image', mediaType: 'image/png', data: PNG.toString('base64') });
  });

  it('refuses a text file and a path outside the project', async () => {
    const r = await rig({ files: { 'a.txt': 'text\n' } });
    live.push(r);
    const s = await r.session();
    expect(await r.run('read_image', { path: 'a.txt' }, s)).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await r.run('read_image', { path: '../x.png' }, s)).toMatchObject({ ok: false });
  });

  it('an .ipynb cell edit round-trips: only that cell changes, the rest is byte-for-byte what it was', async () => {
    const original = `${JSON.stringify(NOTEBOOK, null, 1)}\n`;
    const r = await rig({ files: { 'n.ipynb': original } });
    live.push(r);
    const s = await r.session();
    const read = await r.run('read_notebook', { path: 'n.ipynb' }, s);
    expect(
      read.ok && (read.value as { cells: { type: string; outputs: string[] }[] }).cells.map((c) => c.type),
    ).toEqual(['markdown', 'code', 'code']);
    expect(JSON.stringify(read)).not.toContain('AAAA');
    expect(
      await r.run('edit_notebook', { path: 'n.ipynb', action: 'replace', index: 2, source: 'y = 2\ny' }, s),
    ).toMatchObject({ ok: true });
    const after = JSON.parse(await readFile(path.join(r.root, 'n.ipynb'), 'utf8')) as typeof NOTEBOOK;
    expect(after.metadata).toEqual(NOTEBOOK.metadata);
    expect(after.cells[0]).toEqual(NOTEBOOK.cells[0]);
    expect(after.cells[1]).toEqual(NOTEBOOK.cells[1]);
    expect(after.cells[2]).toMatchObject({ source: ['y = 2\n', 'y'], outputs: [], execution_count: null });
    // insert and delete
    expect(
      await r.run(
        'edit_notebook',
        { path: 'n.ipynb', action: 'insert', index: 0, source: '## Mid', cell_type: 'markdown' },
        s,
      ),
    ).toMatchObject({ ok: true });
    expect(await r.run('edit_notebook', { path: 'n.ipynb', action: 'delete', index: 3 }, s)).toMatchObject({
      ok: true,
    });
    const end = JSON.parse(await readFile(path.join(r.root, 'n.ipynb'), 'utf8')) as typeof NOTEBOOK;
    expect(end.cells.map((c) => c.cell_type)).toEqual(['markdown', 'markdown', 'code']);
    expect(end.cells[2]).toEqual(NOTEBOOK.cells[1]);
    expect(await r.run('edit_notebook', { path: 'n.ipynb', action: 'delete', index: 9 }, s)).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
  });
});
