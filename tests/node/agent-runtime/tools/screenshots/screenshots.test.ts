/** A2c.2 (T0): screenshot_page's checks, against a host that answers the browser run the way the helper does. */
import { afterEach, describe, expect, it } from 'vitest';
import { createScreenshotTools, VIEWPORTS } from '@cuckcode/agent-runtime/tools';
import { done } from '@cuckcode/agent-runtime/testing';
import { rig, type Rig } from '../harness.ts';
import { REFUSED_PATHS, REFUSED_URLS, screenshotRig, fakeBrowserHost, type RunRecord } from './kit.ts';

const live: Rig[] = [];
afterEach(async () => {
  await Promise.all(live.splice(0).map((r) => r.cleanup()));
});

describe('A2c.2 screenshot_page', () => {
  it('reaches the model as an image block, never as base64 in the text', async () => {
    const tools = createScreenshotTools({ isSandboxHost: () => true, appFolder: '.acmecode' });
    const r = await rig({
      runtime: { extraToolSets: [tools] },
      replies: [
        [
          {
            type: 'tool_use',
            id: 's1',
            name: 'screenshot_page',
            input: { url: 'http://localhost:5173/', viewport: 'phone' },
          },
          done('tool_use'),
        ],
        [done('end_turn')],
      ],
    });
    live.push(r);
    const runs: RunRecord[] = [];
    const ports = { ...r.ports, toolHost: fakeBrowserHost(r, 'sandbox', runs) };
    const runtime = (await import('@cuckcode/agent-runtime')).createRuntime(
      ports,
      {
        ...(await import('@cuckcode/agent-runtime')).CODE_PROFILE,
        maxStepsPerTurn: 12,
        toolFolders: [...(await import('@cuckcode/agent-runtime')).CODE_PROFILE.toolFolders, 'screenshots'],
      },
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
    expect(last[0]).toMatchObject({ type: 'tool_result', isError: false });
    const text = (last[0] as { content: string }).content;
    const image = last[1] as { type: string; mediaType: string; data: string };
    expect(image).toMatchObject({ type: 'image', mediaType: 'image/png' });
    expect(image.data.length).toBeGreaterThan(20);
    expect(text).not.toContain(image.data);
    expect(JSON.parse(text)).toMatchObject({ mediaType: 'image/png', width: 390, height: 844, viewport: 'phone' });
  });

  it("refuses every URL that is not this sandbox's own loopback, and starts no browser", async () => {
    const t = await screenshotRig(createScreenshotTools);
    for (const url of REFUSED_URLS) expect(await t.run({ url }), url).toMatchObject({ ok: false, reason: 'refused' });
    expect(t.runs).toEqual([]);
    for (const url of ['http://localhost:3000/a?b=1', 'http://127.0.0.1:8080/', 'http://127.4.5.6/', 'http://[::1]:9/'])
      expect(await t.run({ url }), url).toMatchObject({ ok: true });
    expect(t.runs).toHaveLength(4);
  });

  it('refuses paths outside the project and a call with both or neither target', async () => {
    const t = await screenshotRig(createScreenshotTools);
    for (const path of REFUSED_PATHS)
      expect(await t.run({ path }), path).toMatchObject({ ok: false, reason: 'refused' });
    expect(await t.run({})).toMatchObject({ ok: false, reason: 'refused' });
    expect(await t.run({ url: 'http://localhost:1/', path: 'a.html' })).toMatchObject({ ok: false, reason: 'refused' });
    expect(t.runs).toEqual([]);
    expect(await t.run({ path: 'site/index.html' })).toMatchObject({ ok: true });
    expect(t.runs[0]?.request.target).toEqual({ kind: 'file', value: 'site/index.html' });
  });

  it("runs only through a sandbox host: the hub's own process and no host at all are refused, nothing starts", async () => {
    const hub = await screenshotRig(createScreenshotTools, 'hub-process');
    expect(await hub.run({ url: 'http://localhost:3000/' })).toMatchObject({ ok: false, reason: 'refused' });
    expect(hub.runs).toEqual([]);
    // no helper script was even written to the hub's project
    await expect(
      (await import('node:fs/promises')).stat(`${hub.r.root}/.acmecode/tools/screenshot_page.mjs`),
    ).rejects.toThrow();
  });

  it('the phone preset is portrait, full_page asks for the whole scroll height, the others are landscape', async () => {
    const t = await screenshotRig(createScreenshotTools);
    const phone = await t.run({ url: 'http://localhost:3000/', viewport: 'phone' });
    expect(phone).toMatchObject({ ok: true, value: { width: 390, height: 844 } });
    expect(t.runs[0]?.request).toMatchObject({ width: 390, height: 844, mobile: true, fullPage: false });
    expect(VIEWPORTS.phone.height).toBeGreaterThan(VIEWPORTS.phone.width);
    const full = await t.run({ url: 'http://localhost:3000/', full_page: true });
    expect(t.runs[1]?.request).toMatchObject({ width: 1280, height: 800, fullPage: true });
    expect(full).toMatchObject({ ok: true, value: { width: 1280 } });
    expect(full.ok && (full.value as { height: number }).height).toBeGreaterThan(800);
  });
});
