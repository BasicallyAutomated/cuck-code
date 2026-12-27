/**
 * The browser tools (2026-11-29) against a host that answers the helper the way it does: their schemas, their refusals
 * (a non-sandbox host, a URL off this machine), the requests they send the session's browser (a ping, then the browser
 * started once as a background process with the page network in its config, then `open`/`act`), and their answers (the
 * screenshot as an image part, the page's console lines). The real browser, sandbox and proxy are
 * server/features/sandbox-egress/verify-browser-egress.test.ts.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inProcessToolHost } from '@cuckcode/agent-runtime';
import type { ToolHostPort } from '@cuckcode/agent-runtime/ports';
import {
  BROWSER_ACTIONS,
  BROWSER_HELPER_SOURCE,
  consoleLines,
  createBrowserTools,
  helperReply,
  type AgentToolContext,
  type AnyAgentTool,
  type PageNetworkPort,
} from '@cuckcode/agent-runtime/tools';
import { rig, type Rig } from '../harness.ts';
import { pngOf, REFUSED_URLS } from '../screenshots/kit.ts';

const live: Rig[] = [];
afterEach(async () => {
  await Promise.all(live.splice(0).map((r) => r.cleanup()));
});

interface Sent {
  readonly tool: string;
  readonly command?: string;
  readonly request?: Record<string, unknown>;
}

/** A sandbox-named host whose `browser.mjs call` answers like the helper: no session until the daemon is spawned. */
function fakeBrowserHost(r: Rig, sent: Sent[], name = 'sandbox'): ToolHostPort {
  const real = inProcessToolHost(r.host);
  let daemon = false;
  return {
    hello: async () => ({ ...(await real.hello()), host: { name, version: '1', platform: 'linux' } }),
    call: async (call, options) => {
      if (call.tool === 'proc.spawn') {
        const input = call.input as { command: string };
        sent.push({ tool: 'proc.spawn', command: input.command });
        daemon = true;
        return { ok: true, output: { procId: 'proc-1', pid: 1, startedAt: 1 } };
      }
      if (call.tool !== 'cmd.run') return real.call(call, options);
      const input = call.input as { command: string; stdin?: string };
      const body = JSON.parse(input.stdin ?? '{}') as { request: Record<string, unknown> };
      sent.push({ tool: 'cmd.run', command: input.command, request: body.request });
      let reply: Record<string, unknown>;
      if (!daemon) reply = { ok: false, code: 'no_session', error: 'ENOENT' };
      else if (body.request['op'] === 'ping') reply = { ok: true, open: true, url: null, title: null };
      else {
        const shot = '.acmecode/screenshots/s-1.png';
        await mkdir(path.dirname(path.join(r.root, shot)), { recursive: true });
        await writeFile(path.join(r.root, shot), pngOf(1280, 800));
        reply = {
          ok: true,
          url: 'http://localhost:5173/',
          title: 'Game',
          done: body.request['op'] === 'act' ? { pressed: ['ArrowRight'] } : undefined,
          shot: { path: shot, width: 1280, height: 800 },
          events: [{ level: 'error', text: 'refused by the project’s egress proxy (not_allowed): GET example.com' }],
        };
      }
      return {
        ok: true,
        output: {
          exitCode: 0,
          signal: null,
          termination: 'exit',
          stdout: `${JSON.stringify(reply)}\n`,
          stderr: '',
          truncated: false,
          durationMs: 1,
        },
      };
    },
    setMode: (mode) => real.setMode(mode),
    onPermissionRequest: (handler) => real.onPermissionRequest(handler),
  };
}

async function browserRig(options: { readonly network?: PageNetworkPort; readonly hostName?: string } = {}) {
  const set = createBrowserTools({
    isSandboxHost: (host) => host.name === 'sandbox',
    appFolder: '.acmecode',
    ...(options.network === undefined ? {} : { network: options.network }),
  });
  const r = await rig({ runtime: { extraToolSets: [set] } });
  live.push(r);
  const sent: Sent[] = [];
  const session = await r.session();
  const context: AgentToolContext = {
    session,
    ports: { ...r.ports, toolHost: fakeBrowserHost(r, sent, options.hostName) },
    ledger: session.ledger,
    signal: new AbortController().signal,
    emitPart: () => undefined,
  };
  const run = async (name: string, args: unknown) => {
    const tool = r.runtime.catalogue.get(name) as AnyAgentTool;
    const checked = await tool.input['~standard'].validate(args);
    if (checked.issues !== undefined)
      return {
        ok: false as const,
        reason: 'invalid' as const,
        message: checked.issues.map((i) => i.message).join('; '),
      };
    return tool.execute(context, checked.value);
  };
  return { r, sent, run, session };
}

describe('the browser tools', () => {
  it('say plainly that there is a real browser and what it does', async () => {
    const { r } = await browserRig();
    const open = r.runtime.catalogue.get('browser_open') as AnyAgentTool;
    const act = r.runtime.catalogue.get('browser_act') as AnyAgentTool;
    expect(open.description).toMatch(/REAL web browser/);
    for (const word of ['click', 'type', 'hold', 'screenshot', 'frames', 'server', 'fonts.googleapis.com', 'GET only'])
      expect(open.description + act.description).toContain(word);
    expect(r.runtime.catalogue.get('browser_close')).toBeDefined();
  });

  it('check their input: a known action only, no unknown field, a loopback URL or a project file', async () => {
    const { run, sent } = await browserRig();
    expect(await run('browser_act', { action: 'teleport' })).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await run('browser_act', { action: 'click', selectr: '#go' })).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(await run('browser_open', { url: 'http://localhost:1/', port: 3 })).toMatchObject({ reason: 'invalid' });
    for (const url of REFUSED_URLS) {
      const answer = await run('browser_open', { url });
      expect(answer.ok, url).toBe(false);
    }
    expect(await run('browser_open', { path: '../secret.html' })).toMatchObject({ ok: false, reason: 'refused' });
    expect(sent).toHaveLength(0);
    expect(BROWSER_ACTIONS).toContain('key_down');
    expect(BROWSER_ACTIONS).toContain('evaluate');
  });

  it('run only on a sandbox or a leased host', async () => {
    const { run, sent } = await browserRig({ hostName: 'hub' });
    const answer = await run('browser_open', { url: 'http://localhost:5173/' });
    expect(answer).toMatchObject({ ok: false, reason: 'refused' });
    expect(answer.ok ? '' : answer.message).toMatch(/not a sandbox/);
    expect(sent).toHaveLength(0);
  });

  it('start the browser once with the page network, open the page, act on it, and return the picture as an image', async () => {
    const network: PageNetworkPort = {
      forSession: () =>
        Promise.resolve({ egressSocket: '/tmp/cc-egress-1/abc/egress.sock', runDir: '/tmp/cc-egress-1/s/def' }),
    };
    const { run, sent, r, session } = await browserRig({ network });
    const opened = await run('browser_open', {
      url: 'http://localhost:5173/',
      server: 'npx vite --port 5173',
      server_port: 5173,
    });
    expect(opened.ok, JSON.stringify(opened)).toBe(true);
    const spawns = sent.filter((entry) => entry.tool === 'proc.spawn');
    expect(spawns).toHaveLength(1);
    expect(spawns[0]?.command).toMatch(
      /^node \.acmecode\/tools\/browser\.mjs daemon \.acmecode\/run\/browser-.*\.json$/,
    );
    const configPath = spawns[0]?.command?.split(' ').at(-1) ?? '';
    const config = JSON.parse(await readFile(path.join(r.root, configPath), 'utf8')) as Record<string, unknown>;
    expect(config['egress']).toBe('/tmp/cc-egress-1/abc/egress.sock');
    expect(String(config['socket'])).toMatch(/^\/tmp\/cc-egress-1\/s\/def\/browser-.+\.sock$/);
    expect(await readFile(path.join(r.root, '.acmecode/tools/browser.mjs'), 'utf8')).toBe(BROWSER_HELPER_SOURCE);
    const open = sent.find((entry) => entry.request?.['op'] === 'open');
    expect(open?.request).toMatchObject({
      target: { kind: 'url', value: 'http://localhost:5173/' },
      server: 'npx vite --port 5173',
      serverPort: 5173,
    });
    const value = (opened.ok ? opened.value : {}) as Record<string, unknown>;
    expect(value['image']).toMatchObject({ mediaType: 'image/png' });
    expect(value['console']).toEqual(['error: refused by the project’s egress proxy (not_allowed): GET example.com']);

    const acted = await run('browser_act', { action: 'press', keys: ['ArrowRight'], wait_ms: 50 });
    expect(acted.ok).toBe(true);
    const act = sent.findLast((entry) => entry.request?.['op'] === 'act');
    expect(act?.request).toMatchObject({ op: 'act', action: 'press', keys: ['ArrowRight'], settleMs: 50 });
    expect(sent.filter((entry) => entry.tool === 'proc.spawn')).toHaveLength(1);
    expect(session.id.length).toBeGreaterThan(0);
  });

  it('say so when no page is open, instead of acting on nothing', async () => {
    const { run } = await browserRig();
    const answer = await run('browser_act', { action: 'click', text: 'Start' });
    expect(answer).toMatchObject({ ok: false, reason: 'refused' });
    expect(answer.ok ? '' : answer.message).toMatch(/call browser_open/i);
  });
});

describe('the helper’s answer', () => {
  it('is its last stdout line; anything else is a failure that shows what came', () => {
    expect(helperReply('noise\n{"ok":true,"url":"x"}\n', '')).toMatchObject({ ok: true, url: 'x' });
    expect(helperReply('not json', 'boom')).toMatchObject({ ok: false, code: 'failed' });
    expect(helperReply('{"no":"ok"}', '').ok).toBe(false);
    expect(consoleLines([{ level: 'log', text: 'hi' }])).toEqual(['log: hi']);
  });

  it('the helper holds the pieces the tools rely on: the proxy in the launch, the pause, the key table, the socket', () => {
    for (const piece of [
      "'--proxy-server=http://127.0.0.1:'",
      "'Fetch.enable'",
      "'Fetch.fulfillRequest'",
      'MAP * ~NOTFOUND',
      'arrowleft:',
      "mode === 'daemon'",
      'Input.dispatchKeyEvent',
    ])
      expect(BROWSER_HELPER_SOURCE).toContain(piece);
  });
});
