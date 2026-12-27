/**
 * verify-browser-egress (2026-11-29, the browser tools): the agent's browser through the REAL pieces, end to end:
 * this app's session host (../sessions/hosting.ts › localProjectHost: bubblewrap, the session's mode, the project's
 * proxy bound in), this machine's egress proxy for the project (./local-proxy.ts: runner/src/egress/proxy.ts in this
 * process), a real Chromium driven by the helper over the DevTools protocol, and the REAL internet for the page's
 * assets (Google Fonts and unpkg's three.js), logged in the project's Internet log (`listCodeProjectEgress`).
 *
 * The fixture site (./testing/browser-site.ts) uses a Google Fonts stylesheet and three.js from unpkg, has a button,
 * an input and a tiny canvas game, logs an error on demand, and asks two hosts it must not reach: example.com (not
 * an asset host) and a POST to unpkg.com (an asset host, but not a GET).
 *
 *  1. In a sandbox WITHOUT the internet (the session's mode `sandbox`), the agent starts the site's dev server beside
 *     the browser (`server`), opens it, clicks (by selector and by text), types, presses and holds keys in the game,
 *     takes a burst of frames, reads the console error it triggers and screenshots. The font and three.js load; the
 *     log has the asset hosts allowed (GET), example.com refused (not_allowed) and the POST refused (get_only).
 *  2. Hosting in the default mode (`sandbox-net`): a dev server started as an ordinary background command is reached.
 *  3. The project's Internet setting is the way a sandbox without the internet installs packages: `npm view` works
 *     through the proxy with the registries on, and fails with the network off.
 *
 * Negative controls, each of which must turn a check above red:
 *  - no proxy given to the browser (no page network): the font and three.js do not load;
 *  - the helper with the proxy taken out of Chromium's launch and the page's requests not paused: nothing loads
 *    (the resolver maps every name to NOTFOUND, so there is no way around the proxy);
 *  - the page-asset hosts switched off: the asset requests are refused (no_policy) and nothing loads;
 *  - MUTANT: a proxy whose decision ignores the method: the POST to unpkg.com is let through, which check 1 catches.
 *
 * Needs Linux with bubblewrap able to make a namespace, a Chromium (Playwright's or an installed one) and the
 * internet. Run through heavy: `heavy --mem 8 -- pnpm exec vitest run --project server <this file>`.
 */
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inProcessToolHost, type AgentSession } from '@cuckcode/agent-runtime';
import type { RuntimePorts } from '@cuckcode/agent-runtime/ports';
import {
  BROWSER_HELPER_SOURCE,
  createBrowserTools,
  createScreenshotTools,
  type AgentToolContext,
  type AgentToolResult,
  type AnyAgentTool,
  type PageNetworkPort,
} from '@cuckcode/agent-runtime/tools';
import type {
  CodeEgressRequest,
  CodeProject,
  CodeProjectEgress,
  CodeSession,
} from '../../../src/api/contract/index.ts';
import { EgressProxy, type ProxyListener } from '../../../runner/src/egress/proxy.ts';
import type { Decision } from '../../../runner/src/egress/decide.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { hostingOf } from '../sessions/hosting.ts';
import { sandboxTool } from '../sessions/local-sandbox.ts';
import { pageNetworkFor } from '../sessions/page-network.ts';
import { isCodeSandboxHost } from '../tools/session.ts';
import { LocalEgress, localEgressOf, setLocalEgress } from './local-proxy.ts';
import { BROWSER_SITE, PAGE_STATE } from './testing/browser-site.ts';

/** `BROWSER_PROOF_OUT=<folder>`: the pictures of check 1 are copied there, to look at. */
const PROOF_OUT = process.env['BROWSER_PROOF_OUT'];

interface PageState {
  readonly fonts: readonly string[];
  readonly three: string | null;
  readonly count: string;
  readonly echo: string;
  readonly game: { readonly x: number; readonly held: boolean; readonly keys: readonly string[] };
}

/** A method-blind proxy: every request is decided as if it were a GET (the get_only check is gone). */
class MethodBlindProxy extends EgressProxy {
  protected override decideFor(listener: ProxyListener, host: string, port: number): Decision {
    return super.decideFor(listener, host, port, 'GET');
  }
}

describe.skipIf(process.platform !== 'linux')(
  'the browser tools through the sandbox, the egress proxy and Chromium',
  () => {
    let t: TestServer;
    let principal: Principal;
    const closers: (() => Promise<void>)[] = [];

    beforeAll(async () => {
      expect(await sandboxTool(), 'bubblewrap must be able to make a namespace on this machine').not.toBeNull();
      t = await testServer();
      principal = await localPrincipal(t.built.services.db, new Date());
    }, 120_000);
    afterAll(async () => {
      for (const close of closers.reverse()) await close().catch(() => undefined);
      await localEgressOf(t.built.services)?.close();
      await t.close();
    });

    async function newProject(settings: Record<string, unknown>, commands: 'sandbox' | 'sandbox-net') {
      const made = await t.request('POST', '/v1/code/projects', {
        body: { name: `Browser ${randomUUID().slice(0, 6)}`, source: { kind: 'empty' }, settings },
      });
      expect(made.statusCode, made.body).toBe(200);
      const project = made.json<CodeProject>();
      const open = await openForCode(t.built.services.db, t.built.services, principal, project.id, 'work');
      await mkdir(path.join(open.dir, 'site'), { recursive: true });
      await writeFile(path.join(open.dir, 'site', 'index.html'), BROWSER_SITE);
      const started = await t.request('POST', `/v1/code/projects/${project.id}/sessions`, {
        body: { title: 'browser', toolHost: 'server' },
      });
      expect(started.statusCode, started.body).toBe(200);
      const session = started.json<CodeSession>();
      const limited = await t.request('PATCH', `/v1/code/sessions/${session.id}`, { body: { commands } });
      expect(limited.statusCode, limited.body).toBe(200);
      const opened = await hostingOf(t.built.services).toolHost(principal, project.id, session.id);
      closers.push(() => opened.dispose());
      const port = inProcessToolHost(opened.host);
      // The person allows every action (the gate itself is not what this proves).
      port.onPermissionRequest(() => Promise.resolve('allow_session'));
      const agentSession = { id: session.id, projectId: project.id, parentId: null, subagent: null } as AgentSession;
      const context = {
        session: agentSession,
        ports: { toolHost: port } as unknown as RuntimePorts,
        ledger: { kind: 'test' },
        signal: new AbortController().signal,
        emitPart: () => undefined,
      } as unknown as AgentToolContext;
      return { project, sessionId: session.id, context, port, dir: open.dir };
    }

    function toolsFor(options: { readonly network?: PageNetworkPort | undefined; readonly helperSource?: string }) {
      const set = createBrowserTools({
        isSandboxHost: isCodeSandboxHost,
        appFolder: t.built.services.config.APP_FOLDER,
        ...(options.network === undefined ? {} : { network: options.network }),
        ...(options.helperSource === undefined ? {} : { helperSource: options.helperSource }),
      });
      const tools = set.create({ ports: {} as RuntimePorts, jsonSchemaOf: () => ({}) });
      return async (context: AgentToolContext, name: string, args: unknown): Promise<AgentToolResult<unknown>> => {
        const tool = tools.find((each) => each.name === name) as AnyAgentTool;
        const checked = await tool.input['~standard'].validate(args);
        if (checked.issues !== undefined) throw new Error(`${name}: ${JSON.stringify(checked.issues)}`);
        return tool.execute(context, checked.value);
      };
    }

    const valueOf = (result: AgentToolResult<unknown>): Record<string, unknown> => {
      if (!result.ok) throw new Error(`the tool failed: ${result.reason}: ${result.message}`);
      return result.value as Record<string, unknown>;
    };

    /** The project's Internet log; with `until`, read again (a tunnel is written when it closes) until it holds. */
    async function egressLog(
      projectId: string,
      until: (log: readonly CodeEgressRequest[]) => boolean = () => true,
    ): Promise<readonly CodeEgressRequest[]> {
      let items: readonly CodeEgressRequest[] = [];
      for (let attempt = 0; attempt < 20; attempt += 1) {
        await localEgressOf(t.built.services)?.flush();
        const response = await t.request('GET', `/v1/code/projects/${projectId}/egress`);
        expect(response.statusCode, response.body).toBe(200);
        items = response.json<CodeProjectEgress>().items;
        if (until(items)) return items;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      return items;
    }

    const has = (log: readonly CodeEgressRequest[], method: string, host: string, reason: string) =>
      log.some((item) => item.method === method && item.host === host && item.reason === reason);

    /** Opens the site's file and reads its state: what loaded, in the page itself. */
    async function openAndRead(
      run: ReturnType<typeof toolsFor>,
      context: AgentToolContext,
    ): Promise<{ readonly state: PageState; readonly console: readonly string[] }> {
      const opened = valueOf(await run(context, 'browser_open', { path: 'site/index.html', wait_ms: 500 }));
      const read = valueOf(await run(context, 'browser_act', { action: 'evaluate', expression: PAGE_STATE }));
      const done = read['done'] as { readonly value: PageState };
      return { state: done.value, console: [...(opened['console'] as string[]), ...(read['console'] as string[])] };
    }

    it('1: in a sandbox without the internet, the agent hosts, opens, uses and screenshots a page; its assets load through the proxy, logged', async () => {
      const { project, context, dir } = await newProject({}, 'sandbox');
      const keep = async (name: string, value: Record<string, unknown>) => {
        if (PROOF_OUT === undefined) return;
        await mkdir(PROOF_OUT, { recursive: true });
        await copyFile(path.join(dir, value['screenshot'] as string), path.join(PROOF_OUT, name));
      };
      const run = toolsFor({ network: pageNetworkFor(t.built.services, principal) });
      const opened = valueOf(
        await run(context, 'browser_open', {
          url: 'http://localhost:8765/site/index.html',
          server: 'exec python3 -m http.server 8765 --bind 127.0.0.1',
          server_port: 8765,
          wait_ms: 500,
        }),
      );
      expect(opened['title']).toBe('Browser fixture');
      expect((opened['image'] as { mediaType: string }).mediaType).toBe('image/png');
      expect((opened['server'] as { running: boolean }).running).toBe(true);

      valueOf(await run(context, 'browser_act', { action: 'click', selector: '#go' }));
      valueOf(await run(context, 'browser_act', { action: 'click', text: 'Count' }));
      valueOf(await run(context, 'browser_act', { action: 'type', selector: '#name', text: 'hello' }));
      // The game gets the keys once the field no longer has them (as for a person: click the game first).
      valueOf(await run(context, 'browser_act', { action: 'click', selector: '#game', screenshot: false }));
      valueOf(await run(context, 'browser_act', { action: 'press', keys: ['ArrowRight', 'ArrowRight', 'ArrowRight'] }));
      valueOf(await run(context, 'browser_act', { action: 'key_down', key: 'Space', screenshot: false }));
      const heldState = valueOf(
        await run(context, 'browser_act', { action: 'evaluate', expression: 'window.__game.held' }),
      );
      expect((heldState['done'] as { value: unknown }).value).toBe(true);
      valueOf(await run(context, 'browser_act', { action: 'key_up', key: 'Space', screenshot: false }));
      valueOf(await run(context, 'browser_act', { action: 'hold', key: 'ArrowRight', ms: 300 }));
      const frames = valueOf(await run(context, 'browser_act', { action: 'frames', count: 3, ms: 100 }));
      await keep('frames.png', frames);
      expect((frames['image'] as { mediaType: string }).mediaType).toBe('image/png');
      expect((frames['done'] as { frames: unknown[] }).frames.length).toBe(3);
      const boom = valueOf(await run(context, 'browser_act', { action: 'click', text: 'Break' }));
      expect((boom['console'] as string[]).join('\n')).toContain('boom from the fixture');
      const shot = valueOf(await run(context, 'browser_act', { action: 'screenshot', full_page: true }));
      await keep('page.png', shot);
      expect(shot['width']).toBe(1280);

      const read = valueOf(await run(context, 'browser_act', { action: 'evaluate', expression: PAGE_STATE }));
      const state = (read['done'] as { value: PageState }).value;
      expect(state.fonts, 'the Google font loaded through the proxy').toContain('loaded');
      expect(state.three, 'three.js loaded from unpkg through the proxy').toMatch(/^\d+$/);
      expect(state.count).toBe('2');
      expect(state.echo).toBe('hello');
      expect(state.game.x).toBeGreaterThanOrEqual(40);
      expect(state.game.held).toBe(false);

      const log = await egressLog(project.id, (items) => has(items, 'POST', 'unpkg.com', 'get_only'));
      expect(has(log, 'GET', 'fonts.googleapis.com', 'allowed'), JSON.stringify(log)).toBe(true);
      expect(has(log, 'GET', 'fonts.gstatic.com', 'allowed'), JSON.stringify(log)).toBe(true);
      expect(has(log, 'GET', 'unpkg.com', 'allowed'), JSON.stringify(log)).toBe(true);
      expect(has(log, 'GET', 'example.com', 'not_allowed'), 'a host off every list is refused and logged').toBe(true);
      expect(has(log, 'POST', 'unpkg.com', 'get_only'), 'a POST to an asset host is refused and logged').toBe(true);
      expect(log.some((item) => item.method === 'POST' && item.decision === 'allowed')).toBe(false);
      valueOf(await run(context, 'browser_close', {}));
    }, 240_000);

    it('2: in the default mode, a dev server started as a background command is reached by the browser', async () => {
      const { context, port } = await newProject({}, 'sandbox-net');
      // This machine's own loopback in this mode: a port nothing else here is likely to hold.
      const serverPort = 20_000 + Math.floor(Math.random() * 20_000);
      const spawned = await port.call(
        {
          tool: 'proc.spawn',
          input: { command: `exec python3 -m http.server ${String(serverPort)} --bind 127.0.0.1`, label: 'site' },
        },
        { signal: new AbortController().signal },
      );
      expect(spawned.ok, JSON.stringify(spawned)).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const run = toolsFor({ network: pageNetworkFor(t.built.services, principal) });
      const opened = valueOf(
        await run(context, 'browser_open', { url: `http://localhost:${String(serverPort)}/site/index.html` }),
      );
      expect(opened['title']).toBe('Browser fixture');
      valueOf(await run(context, 'browser_close', {}));
    }, 120_000);

    it('3: a sandbox without the internet installs from npm through the proxy when the registries are on, and not when off', async () => {
      const npm =
        'npm view is-number version --registry https://registry.npmjs.org/ --fetch-retries 0 --fetch-timeout 20000';
      const on = await newProject({ network: 'registries' }, 'sandbox');
      const ran = await on.port.call(
        { tool: 'cmd.run', input: { command: npm, timeoutMs: 60_000 } },
        { signal: new AbortController().signal },
      );
      expect(ran.ok && ran.output.exitCode, JSON.stringify(ran)).toBe(0);
      const npmLog = await egressLog(on.project.id, (items) => has(items, 'CONNECT', 'registry.npmjs.org', 'allowed'));
      expect(has(npmLog, 'CONNECT', 'registry.npmjs.org', 'allowed'), JSON.stringify(npmLog)).toBe(true);
      const off = await newProject({}, 'sandbox');
      const refused = await off.port.call(
        { tool: 'cmd.run', input: { command: npm, timeoutMs: 60_000 } },
        { signal: new AbortController().signal },
      );
      expect(refused.ok && refused.output.exitCode).not.toBe(0);
    }, 180_000);

    it('4: screenshot_page loads the page assets through the same proxy, and names what was refused', async () => {
      const { project, context } = await newProject({}, 'sandbox');
      const set = createScreenshotTools({
        isSandboxHost: isCodeSandboxHost,
        appFolder: t.built.services.config.APP_FOLDER,
        network: pageNetworkFor(t.built.services, principal) as PageNetworkPort,
      });
      const tool = set.create({ ports: {} as RuntimePorts, jsonSchemaOf: () => ({}) })[0] as AnyAgentTool;
      const checked = await tool.input['~standard'].validate({ path: 'site/index.html', wait_ms: 800 });
      if (checked.issues !== undefined) throw new Error(JSON.stringify(checked.issues));
      const shot = valueOf(await tool.execute(context, checked.value));
      await (async () => {
        if (PROOF_OUT === undefined) return;
        const open = await openForCode(t.built.services.db, t.built.services, principal, project.id, 'read');
        await copyFile(path.join(open.dir, shot['path'] as string), path.join(PROOF_OUT, 'screenshot_page.png'));
      })();
      expect((shot['pageProblems'] as string[]).join('\n')).toMatch(/get_only\): POST unpkg\.com/);
      const log = await egressLog(project.id, (items) => has(items, 'GET', 'fonts.gstatic.com', 'allowed'));
      expect(has(log, 'GET', 'fonts.googleapis.com', 'allowed'), JSON.stringify(log)).toBe(true);
      expect(has(log, 'GET', 'fonts.gstatic.com', 'allowed'), JSON.stringify(log)).toBe(true);
      expect(has(log, 'GET', 'unpkg.com', 'allowed'), JSON.stringify(log)).toBe(true);
    }, 120_000);

    it('control: no proxy given to the browser, the font and three.js do not load', async () => {
      const { context } = await newProject({}, 'sandbox');
      const { state, console } = await openAndRead(toolsFor({}), context);
      expect(state.fonts).not.toContain('loaded');
      expect(state.three).toBeNull();
      expect(console.join('\n')).toContain('blocked');
      valueOf(await toolsFor({})(context, 'browser_close', {}));
    }, 120_000);

    it('control: the proxy taken out of the browser (no pause, no --proxy-server), nothing loads around it', async () => {
      const mutant = BROWSER_HELPER_SOURCE.replace(
        "await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }, sessionId);",
        '',
      ).replace("...(relay ? ['--proxy-server=http://127.0.0.1:' + relay.address().port] : []),", '');
      expect(mutant).not.toBe(BROWSER_HELPER_SOURCE);
      expect(mutant).not.toContain('Fetch.enable');
      expect(mutant).not.toContain('--proxy-server');
      const { context } = await newProject({}, 'sandbox-net');
      const run = toolsFor({ network: pageNetworkFor(t.built.services, principal), helperSource: mutant });
      const { state } = await openAndRead(run, context);
      expect(state.fonts).not.toContain('loaded');
      expect(state.three).toBeNull();
      valueOf(await run(context, 'browser_close', {}));
    }, 120_000);

    it('control: the page-asset hosts switched off, the asset requests are refused and logged', async () => {
      const { project, context } = await newProject({ networkAssets: false }, 'sandbox');
      const run = toolsFor({ network: pageNetworkFor(t.built.services, principal) });
      const { state } = await openAndRead(run, context);
      expect(state.fonts).not.toContain('loaded');
      expect(state.three).toBeNull();
      const log = await egressLog(project.id, (items) => has(items, 'GET', 'fonts.googleapis.com', 'no_policy'));
      expect(has(log, 'GET', 'fonts.googleapis.com', 'no_policy'), JSON.stringify(log)).toBe(true);
      expect(log.some((item) => item.decision === 'allowed')).toBe(false);
      valueOf(await run(context, 'browser_close', {}));
    }, 120_000);

    it('MUTANT: a proxy deciding without the method lets the POST through, which check 1 catches', async () => {
      const services = t.built.services;
      const real = localEgressOf(services);
      await real?.close();
      const mutant = new LocalEgress(services, { makeProxy: (deps) => new MethodBlindProxy(deps) });
      setLocalEgress(services, mutant);
      try {
        const { project, context } = await newProject({}, 'sandbox');
        const run = toolsFor({ network: pageNetworkFor(services, principal) });
        await openAndRead(run, context);
        const log = await egressLog(project.id, (items) => items.some((item) => item.method === 'POST'));
        // Check 1's POST line would fail: the POST was let through instead of refused.
        expect(has(log, 'POST', 'unpkg.com', 'get_only')).toBe(false);
        expect(
          log.some((item) => item.method === 'POST' && item.host === 'unpkg.com' && item.decision === 'allowed'),
        ).toBe(true);
        valueOf(await run(context, 'browser_close', {}));
      } finally {
        await mutant.close();
        if (real !== null) setLocalEgress(services, new LocalEgress(services));
      }
    }, 120_000);
  },
);
