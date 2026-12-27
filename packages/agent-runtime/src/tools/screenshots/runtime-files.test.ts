/**
 * Backlog browser-open-target-fragment-not-stripped, screenshot-too-large-no-downscale and
 * tool-runtime-files-rewrite-in-project.
 */
import { describe, expect, it } from 'vitest';
import { BROWSER_CORE } from '../browser/core.ts';
import { ensureFile } from '../shared/ensure-file.ts';
import { createScreenshotTools } from './index.ts';
import type { AgentToolContext } from '../types.ts';

interface Call {
  readonly tool: string;
  readonly input: Record<string, unknown>;
}

function fakeContext(
  answer: (call: Call) => { ok: true; output: unknown } | { ok: false; error: { code: string; message: string } },
  calls: Call[],
): AgentToolContext {
  return {
    session: { id: 's1' },
    signal: new AbortController().signal,
    ports: {
      toolHost: {
        hello: () => Promise.resolve({ host: { kind: 'sandbox' } }),
        call: (request: Call) => {
          calls.push(request);
          return Promise.resolve(answer(request));
        },
      },
    },
  } as unknown as AgentToolContext;
}

describe('a file target with a fragment or query', () => {
  it('looks the file up without it and keeps it on the URL', () => {
    const real = '/proj';
    const files = new Set(['/proj/site/index.html']);
    const path = {
      sep: '/',
      resolve: (root: string, name: string) => `${root}/${name}`,
      relative: (_root: string, file: string) => file,
    };
    const start = BROWSER_CORE.indexOf('function resolveTarget');
    const end = BROWSER_CORE.indexOf('// The project', start);
    // The function under test only exists as source text in the page script, so the test has to evaluate that text.
    // eslint-disable-next-line @typescript-eslint/no-implied-eval, no-new-func -- evaluates the repo's own page-script source, nothing external
    const factory = new Function(
      'path',
      'existsSync',
      'realpathSync',
      'LOOPBACK',
      `${BROWSER_CORE.slice(start, end)}\nreturn resolveTarget;`,
    ) as (...parts: unknown[]) => (target: unknown, root: string) => { file: string; suffix: string };
    const resolveTarget = factory(
      path,
      (file: string) => files.has(file),
      (file: string) => file,
      /^localhost$/,
    );
    const got = resolveTarget({ kind: 'file', value: 'site/index.html?a=1#reel' }, real);
    expect(got.file).toBe('/proj/site/index.html');
    expect(got.suffix).toBe('?a=1#reel');
    expect(() => resolveTarget({ kind: 'file', value: 'site/none.html#x' }, real)).toThrow(
      'no such file: site/none.html',
    );
  });
});

describe('the tool runtime files', () => {
  it('are not rewritten when they already hold the same content', async () => {
    const calls: Call[] = [];
    const context = fakeContext((call) => {
      if (call.tool === 'fs.stat') return { ok: true, output: { etag: 'sha256:a' } };
      if (call.tool === 'fs.read') return { ok: true, output: { content: 'SOURCE' } };
      return { ok: true, output: { etag: 'sha256:a' } };
    }, calls);
    expect((await ensureFile(context, '.x/tools/a.mjs', 'SOURCE')).ok).toBe(true);
    expect(calls.map((c) => c.tool)).not.toContain('fs.write');
  });

  it('are written when missing or different', async () => {
    const calls: Call[] = [];
    const context = fakeContext((call) => {
      if (call.tool === 'fs.stat') return { ok: true, output: { etag: 'sha256:old' } };
      if (call.tool === 'fs.read') return { ok: true, output: { content: 'OLD' } };
      return { ok: true, output: { etag: 'sha256:new' } };
    }, calls);
    await ensureFile(context, '.x/tools/b.mjs', 'NEW');
    expect(calls.map((c) => c.tool)).toContain('fs.write');
  });
});

describe('screenshot_page on a picture too big to send', () => {
  it('takes it again smaller, and says what to change when it is still too big', async () => {
    const tool = createScreenshotTools({ isSandboxHost: () => true, appFolder: '.cuckcode' })
      .create({} as never)
      .find((t) => t.name === 'screenshot_page');
    if (tool === undefined) throw new Error('no tool');
    const scales: number[] = [];
    const run = (tooBigUntil: number) => {
      scales.length = 0;
      let last = 1;
      const context = fakeContext((call) => {
        if (call.tool === 'fs.stat') return { ok: false, error: { code: 'not_found', message: 'no' } };
        if (call.tool === 'fs.write') return { ok: true, output: { etag: 'e' } };
        if (call.tool === 'cmd.run') {
          last = (JSON.parse(String(call.input['stdin'])) as { scale: number }).scale;
          scales.push(last);
          return { ok: true, output: { exitCode: 0, termination: 'exit', stdout: '', stderr: '' } };
        }
        if (call.tool === 'fs.readImage')
          return last > tooBigUntil
            ? { ok: false, error: { code: 'too_large', message: 'the image exceeds maxReadBytes' } }
            : {
                ok: true,
                output: { path: 'p', mediaType: 'image/png', data: 'AA', width: 1, height: 1, size: 1, scaled: false },
              };
        return { ok: false, error: { code: 'x', message: call.tool } };
      }, []);
      return tool.execute(context, { url: 'http://localhost:3000/', full_page: true });
    };
    expect((await run(0.5)).ok).toBe(true);
    expect(scales).toEqual([1, 0.5]);
    const failed = await run(0);
    expect(failed.ok).toBe(false);
    expect(scales).toEqual([1, 0.5, 0.25]);
    expect(JSON.stringify(failed)).toContain('full_page=false');
  });
});
