/**
 * A2c.2 mutants: each check in screenshot_page is dropped in turn (a copy of the source with one line changed) and the
 * checks' own tests must notice. A mutant nothing catches means the check was decoration.
 */
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { done } from '@cuckcode/agent-runtime/testing';
import { createRuntime, CODE_PROFILE } from '@cuckcode/agent-runtime';
import { rig } from '../harness.ts';
import { fakeBrowserHost, type RunRecord } from './kit.ts';
import { REFUSED_PATHS, REFUSED_URLS, screenshotRig, type MakeTools } from './kit.ts';

const SOURCE = path.resolve(
  fileURLToPath(import.meta.url),
  '../../../../../../packages/agent-runtime/src/tools/screenshots',
);

async function withMutant<T>(
  name: string,
  edit: (source: string) => string,
  body: (make: MakeTools) => Promise<T>,
): Promise<T> {
  const original = await readFile(path.join(SOURCE, 'index.ts'), 'utf8');
  const mutated = edit(original);
  expect(mutated, `mutant ${name} changed nothing`).not.toBe(original);
  const file = path.join(SOURCE, `mutant-${name}.ts`);
  await writeFile(file, mutated);
  try {
    const mod = (await import(/* @vite-ignore */ file)) as { createScreenshotTools: MakeTools };
    return await body(mod.createScreenshotTools);
  } finally {
    await rm(file, { force: true });
  }
}

const dropIf = (marker: string) => (s: string) =>
  s.replace(new RegExp(String.raw`if \(([^\n]*)\)\s*// check:${marker}`), `if (false) // check:${marker}`);

/** The image-block check: the model must get the picture as an image part and the text must hold no base64. */
async function imageVerdict(make: MakeTools): Promise<{ imageBlock: boolean; base64InText: boolean }> {
  const tools = make({ isSandboxHost: () => true, appFolder: '.acmecode' });
  const r = await rig({
    runtime: { extraToolSets: [tools] },
    replies: [
      [
        { type: 'tool_use', id: 's1', name: 'screenshot_page', input: { url: 'http://localhost:1/' } },
        done('tool_use'),
      ],
      [done('end_turn')],
    ],
  });
  try {
    const ports = { ...r.ports, toolHost: fakeBrowserHost(r, 'sandbox', [] as RunRecord[]) };
    const runtime = createRuntime(
      ports,
      { ...CODE_PROFILE, maxStepsPerTurn: 12, toolFolders: [...CODE_PROFILE.toolFolders, 'screenshots'] },
      { jsonSchemaOf: () => ({}), extraToolSets: [tools] },
    );
    const s = await runtime.createSession({
      projectId: 'p1',
      title: 't',
      mode: 'bypass',
      ceiling: { max: 'bypass', reason: 'keys' },
    });
    await runtime.runTurn(s.id, 'look', r.io, new AbortController().signal);
    const last = r.model.requests[1]?.messages.at(-1)?.content ?? [];
    const image = last.find((p) => (p as { type: string }).type === 'image') as { data: string } | undefined;
    const text = (last[0] as { content: string }).content;
    return {
      imageBlock: image !== undefined,
      base64InText: image !== undefined ? text.includes(image.data) : text.includes('"data":'),
    };
  } finally {
    await r.cleanup();
  }
}

describe('A2c.2 mutants', () => {
  it('control: the real tool passes every verdict', async () => {
    const real = (await import('@cuckcode/agent-runtime/tools')).createScreenshotTools;
    expect(await imageVerdict(real)).toEqual({ imageBlock: true, base64InText: false });
  });

  it('dropping the loopback check lets an outside URL start a browser (caught)', async () => {
    const started = await withMutant('loopback', dropIf('loopback'), async (make) => {
      const t = await screenshotRig(make);
      for (const url of REFUSED_URLS) await t.run({ url });
      return t.runs.length;
    });
    expect(started).toBeGreaterThan(0);
  });

  it('dropping the path check lets a path outside the project through (caught)', async () => {
    const started = await withMutant('path', dropIf('path'), async (make) => {
      const t = await screenshotRig(make);
      for (const p of REFUSED_PATHS) await t.run({ path: p });
      return t.runs.length;
    });
    expect(started).toBeGreaterThan(0);
  });

  it("dropping the sandbox check runs the browser in the hub's own process (caught)", async () => {
    const started = await withMutant('sandbox', dropIf('sandbox'), async (make) => {
      const t = await screenshotRig(make, 'hub-process');
      await t.run({ url: 'http://localhost:3000/' });
      return t.runs.length;
    });
    expect(started).toBeGreaterThan(0);
  });

  it('dropping the image block means the model never sees the picture (caught)', async () => {
    const verdict = await withMutant('noimage', (s) => s.replace(/image: \{ mediaType, data \},?/, ''), imageVerdict);
    expect(verdict.imageBlock).toBe(false);
  });

  it('putting the bytes in the result text as well puts base64 in the text (caught)', async () => {
    const verdict = await withMutant(
      'b64',
      (s) => s.replace(/value: \{(\s*)path,/, 'value: {$1data,$1path,'),
      imageVerdict,
    );
    expect(verdict.base64InText).toBe(true);
  });
});
