/**
 * The `browser` folder (2026-11-29, owner: agents): a real headless Chromium the agent USES, the way a person would, over
 * several calls. `browser_open` opens a page in the session's own browser (starting it, and the agent's dev server
 * beside it when asked); `browser_act` does one thing to it (click, type, press or hold keys, scroll, wait, resize,
 * evaluate, a screenshot or a burst of frames) and answers with a screenshot and what the page said since the last
 * call; `browser_close` ends it. `screenshot_page` (../screenshots/) stays the one-shot look.
 *
 * It runs under the same rules as `screenshot_page`: only on a sandbox or a leased tool host (`isSandboxHost`), never
 * in the hub's process; a target is this machine's loopback or a project file, checked here and again in the helper.
 * Every call is tool-host calls (`fs.write` of the helper, `proc.spawn` of the browser, `cmd.run` of each request), so
 * the host's gate decides each one as an action, like any command.
 *
 * The browser is one background process per agent session (./helper.ts › daemon), reached over a Unix socket: in
 * the session's run folder when the host supplies one (`PageNetworkPort`), else in the project's app folder. It stays
 * open across calls, ends after `idleMs` unused or with its process (a turn's end stops the tool host's background
 * processes), and a later call says so and opens a new one.
 *
 * Its network: loopback directly; everything else only through the project's egress proxy (`PageNetworkPort`'s
 * socket), where the project's Internet settings and the page-asset hosts (GET and HEAD only) decide each request and
 * every one is written down. No proxy here: nothing but loopback loads (./core.ts).
 */
import type { HostInfo } from '@cuckcode/tool-host/protocol';
import { ensureFile } from '../shared/ensure-file.ts';
import { hostCall } from '../shared/host-call.ts';
import { f, object } from '../shared/schema.ts';
import { defineTool, defineToolSet, type AgentToolContext, type AgentToolResult, type ToolSet } from '../types.ts';
import { isAppFolder } from '../instructions/index.ts';
import type { AgentSession } from '../../types.ts';
import { targetRefusal, VIEWPORTS, type ViewportName } from '../screenshots/index.ts';
import { BROWSER_HELPER_SOURCE, browserHelperPath } from './helper.ts';

/** Where a session's browser reaches the internet, and where its session socket lives (the host's answer). */
export interface PageNetwork {
  /** The project's egress proxy (a Unix socket on the session's host); null: nothing but loopback loads. */
  readonly egressSocket: string | null;
  /** A short folder of the session tree's own on its host, for the browser's socket; null: the project's app folder. */
  readonly runDir: string | null;
}

export interface PageNetworkPort {
  forSession(session: AgentSession): Promise<PageNetwork>;
}

export interface BrowserToolOptions {
  /** True only for a sandbox or a leased machine; false for the hub's own process or anything unknown. */
  readonly isSandboxHost: (host: HostInfo) => boolean;
  /** The host app's project folder (`.acmecode`): the helper goes in `<appFolder>/tools/`, pictures in `screenshots/`. */
  readonly appFolder: string;
  /** The session's page network (absent: nothing but loopback loads, and the socket is in the app folder). */
  readonly network?: PageNetworkPort;
  /** How long the browser stays open unused (default 10 minutes). */
  readonly idleMs?: number;
  /** The helper's source (default ./helper.ts): a test's mutant of one of its checks, never set otherwise. */
  readonly helperSource?: string;
}

/** The page-asset hosts as the descriptions name them (the contract's PAGE_ASSET_HOSTS; the runtime imports no app). */
const ASSET_HOSTS_TEXT =
  'fonts.googleapis.com, fonts.gstatic.com, unpkg.com, cdn.jsdelivr.net, cdnjs.cloudflare.com, esm.sh and cdn.skypack.dev';
const DEFAULT_IDLE_MS = 10 * 60_000;
/** How long one browser call may take (the helper's own limits are inside it: 30 s a load, 60 s a dev server). */
const CALL_TIMEOUT_MS = 120_000;

export const BROWSER_ACTIONS = [
  'click',
  'double_click',
  'move',
  'type',
  'press',
  'key_down',
  'key_up',
  'hold',
  'scroll',
  'wait',
  'wait_for',
  'viewport',
  'evaluate',
  'screenshot',
  'frames',
  'reload',
  'back',
  'console',
] as const;
export type BrowserAction = (typeof BROWSER_ACTIONS)[number];

const VIEWPORT_NAMES = Object.keys(VIEWPORTS) as ViewportName[];

const openInput = object({
  url: f
    .string(
      'A page on this machine: http://localhost:PORT/… (or 127.0.0.1) — a dev server you started, or the one `server` starts. Anything else is refused.',
      { min: 1, max: 2000 },
    )
    .optional(),
  path: f
    .string('Or an HTML file in the project, relative to its root (served from a private local server).', {
      min: 1,
      max: 4096,
    })
    .optional(),
  server: f
    .string(
      'A dev-server command to start beside the browser and keep running with it, such as `npx vite --port 5173` or `python3 -m http.server 8000`; it shares the browser’s loopback.',
      { min: 1, max: 4000 },
    )
    .optional(),
  server_port: f
    .integer('With server: the port it listens on; the page opens once it answers (at most 60 s).', {
      min: 1,
      max: 65535,
    })
    .optional(),
  viewport: f
    .enum(
      'Screen size: desktop 1280x800 (default), laptop 1440x900, tablet 768x1024, phone 390x844, phone-landscape.',
      VIEWPORT_NAMES,
    )
    .optional(),
  wait_ms: f
    .integer('Extra time after load for late scripts and animations, in ms (default 300).', { min: 0, max: 10_000 })
    .optional(),
  full_page: f.boolean('Screenshot the whole scroll height, not just the screen.').optional(),
  screenshot: f.boolean('Take a screenshot once it loads (default true).').optional(),
});

const actInput = object({
  action: f.enum(
    'What to do: click, double_click, move (hover), type, press (keys one after another), key_down / key_up (hold a key across calls), hold (keys down for ms, then up), scroll, wait (ms), wait_for (a selector or text to appear), viewport, evaluate (a JavaScript expression), screenshot, frames (a burst of screenshots for an animation), reload, back, console (just read what the page said).',
    BROWSER_ACTIONS,
  ),
  selector: f
    .string('A CSS selector for the element (click, move, type, scroll, wait_for).', { min: 1, max: 1000 })
    .optional(),
  text: f
    .string(
      'click / move / wait_for: the visible text of the element (a button’s label). type: the text to type into the focused field (or `selector` first).',
      { min: 0, max: 10_000 },
    )
    .optional(),
  x: f
    .integer('A point on the page, in CSS pixels from the left (click, move, scroll).', { min: 0, max: 20_000 })
    .optional(),
  y: f.integer('A point on the page, in CSS pixels from the top.', { min: 0, max: 20_000 }).optional(),
  key: f
    .string(
      'One key: a character (a, A, 7, /), or Enter, Space, Tab, Escape, Backspace, ArrowLeft/Right/Up/Down, Home, End, PageUp, PageDown, F1–F12, KeyW, Digit3; a chord such as Control+a.',
      { min: 1, max: 40 },
    )
    .optional(),
  keys: f.strings('press / hold: several keys (pressed one after another, or held together).', 50).optional(),
  ms: f
    .integer(
      'wait / hold: how long (default 500). wait_for / evaluate: the most to wait (default 10000). press: a pause between keys. frames: between frames (default 250).',
      { min: 0, max: 60_000 },
    )
    .optional(),
  dx: f.integer('scroll: pixels to the right (negative: left).', { min: -100_000, max: 100_000 }).optional(),
  dy: f.integer('scroll: pixels down (negative: up; default 400).', { min: -100_000, max: 100_000 }).optional(),
  expression: f
    .string(
      'evaluate: a JavaScript expression run in the page (a promise is awaited); its JSON value comes back (at most 8000 characters).',
      { min: 1, max: 20_000 },
    )
    .optional(),
  viewport: f.enum('viewport: the new screen size.', VIEWPORT_NAMES).optional(),
  count: f.integer('frames: how many (2 to 9, default 4).', { min: 2, max: 9 }).optional(),
  wait_ms: f
    .integer('Time to let the page react before the screenshot, in ms (default 0).', { min: 0, max: 10_000 })
    .optional(),
  screenshot: f
    .boolean('Take a screenshot after the action (default true; false for evaluate, console and frames).')
    .optional(),
  full_page: f.boolean('The screenshot covers the whole scroll height.').optional(),
});

const closeInput = object({});

/** One answer of the helper (`browser.mjs call`), as it prints it. */
interface HelperReply {
  readonly ok: boolean;
  readonly code?: string;
  readonly error?: string;
  readonly url?: string | null;
  readonly title?: string | null;
  readonly viewport?: unknown;
  readonly done?: Record<string, unknown>;
  readonly shot?: { readonly path: string; readonly width: number; readonly height: number };
  readonly server?: unknown;
  readonly events?: readonly { readonly level: string; readonly text: string }[];
  readonly open?: boolean;
}

/** The helper's last stdout line as its answer, or a failure that says what came instead. */
export function helperReply(stdout: string, stderr: string): HelperReply {
  const last = stdout.trim().split('\n').at(-1) ?? '';
  try {
    const parsed = JSON.parse(last) as unknown;
    if (typeof parsed === 'object' && parsed !== null && typeof (parsed as { ok?: unknown }).ok === 'boolean')
      return parsed as HelperReply;
  } catch {
    // Below.
  }
  return {
    ok: false,
    code: 'failed',
    error: `the browser helper answered nothing readable: ${stderr.slice(-1000) || last.slice(-500)}`,
  };
}

/** What the page said, as lines for the model: `error: …`, `log: …`, `warn: …`. */
export function consoleLines(events: HelperReply['events']): string[] {
  return (events ?? []).slice(-60).map((event) => `${event.level}: ${event.text}`);
}

const sessionKey = (session: AgentSession): string => session.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);

export function createBrowserTools(options: BrowserToolOptions): ToolSet {
  if (!isAppFolder(options.appFolder)) throw new Error(`not an app folder: ${options.appFolder}`);
  const helper = browserHelperPath(options.appFolder);
  const idleMs = options.idleMs ?? DEFAULT_IDLE_MS;

  /** The session's socket and network, the helper written, the host checked; or why the browser cannot run here. */
  async function prepare(
    context: AgentToolContext,
  ): Promise<AgentToolResult<{ readonly socket: string; readonly network: PageNetwork }>> {
    const host = context.ports.toolHost;
    if (host === null)
      return {
        ok: false,
        reason: 'refused',
        message:
          'this conversation has no project, so it has no browser: the browser tools run in a project session’s sandbox',
      };
    const hello = await host.hello();
    if (!options.isSandboxHost(hello.host))
      // check:sandbox
      return {
        ok: false,
        reason: 'refused',
        message:
          "this tool host is not a sandbox or a leased machine; the browser runs only there, never in the hub's own process",
      };
    const written = await ensureFile(context, helper, options.helperSource ?? BROWSER_HELPER_SOURCE);
    if (!written.ok) return written;
    const network = (await options.network?.forSession(context.session)) ?? { egressSocket: null, runDir: null };
    const key = sessionKey(context.session);
    const socket = `${network.runDir ?? `${options.appFolder}/run`}/browser-${key}.sock`;
    return { ok: true, value: { socket, network } };
  }

  /** One request to the session's browser; `waitMs` waits for one that is still starting. */
  async function request(
    context: AgentToolContext,
    socket: string,
    body: Record<string, unknown>,
    waitMs = 0,
  ): Promise<AgentToolResult<HelperReply>> {
    const ran = await hostCall(context, 'cmd.run', {
      command: `node ${helper} call`,
      stdin: JSON.stringify({ socket, request: body, waitMs }),
      timeoutMs: CALL_TIMEOUT_MS,
    });
    if (!ran.ok) return ran;
    if (ran.value.exitCode !== 0)
      return {
        ok: false,
        reason: 'failed',
        message: `the browser call ended (${ran.value.termination}, exit ${String(ran.value.exitCode)}): ${ran.value.stderr.slice(-1500)}`,
      };
    return { ok: true, value: helperReply(ran.value.stdout, ran.value.stderr) };
  }

  /** The tool's answer from the helper's: the page, what it said, and the screenshot as an image part. */
  async function answer(context: AgentToolContext, reply: HelperReply): Promise<AgentToolResult<unknown>> {
    if (!reply.ok)
      return {
        ok: false,
        reason: reply.code === 'action_failed' ? 'failed' : 'refused',
        message:
          (reply.error ?? 'the browser did not answer') +
          (reply.events !== undefined && reply.events.length > 0
            ? ` | the page said: ${consoleLines(reply.events).join(' | ').slice(0, 1500)}`
            : ''),
      };
    const base = {
      url: reply.url ?? null,
      title: reply.title ?? null,
      ...(reply.viewport === undefined ? {} : { viewport: reply.viewport }),
      ...(reply.done === undefined ? {} : { done: reply.done }),
      console: consoleLines(reply.events),
      ...(reply.server === undefined || reply.server === null ? {} : { server: reply.server }),
    };
    const picture = reply.done?.['sheet'] as HelperReply['shot'] | undefined;
    const shot = picture ?? reply.shot;
    if (shot === undefined) return { ok: true, value: base };
    const read = await hostCall(context, 'fs.readImage', { path: shot.path });
    if (!read.ok) return { ok: true, value: { ...base, screenshot: shot.path, screenshotError: read.message } };
    const { mediaType, data, width, height, scaled } = read.value;
    return {
      ok: true,
      value: { ...base, screenshot: shot.path, width, height, scaled, image: { mediaType, data } }, // check:image
    };
  }

  const notOpen = (reply: HelperReply): boolean =>
    !reply.ok && (reply.code === 'no_session' || reply.code === 'no_page');

  return defineToolSet('browser', () => [
    defineTool({
      name: 'browser_open',
      description:
        'You have a REAL web browser here (headless Chromium in this session’s sandbox): use it to test web pages, ' +
        'apps and games the way a person would. This opens a page in it and keeps it open for browser_act, which ' +
        'clicks, types, presses and holds keys (to play a game), scrolls, waits, resizes, runs JavaScript, reads the ' +
        'console and takes screenshots or a burst of frames. Give `url` (a page on this machine: ' +
        'http://localhost:PORT/…) or `path` (an HTML file in the project, served from a private local server, so ' +
        'modules, fetches and 3D models load as when hosted). To host a site, give `server` (a dev-server command: ' +
        '`npx vite --port 5173`, `npx serve -l 3000`, `python3 -m http.server 8000`) and `server_port`: it starts ' +
        'beside the browser and the page opens once it answers. Do that rather than a separate run_command in a ' +
        'sandbox without the internet, where each command has its own loopback. The page may load fonts and ' +
        `libraries from ${ASSET_HOSTS_TEXT} (GET only), and whatever the project's Internet settings allow, all ` +
        'through the project’s egress proxy; any other host is refused and `console` says which. Returns a ' +
        'screenshot, the URL and title, and `console`: what the page logged, its errors and the requests that were ' +
        `refused. Opening again navigates the same browser. It closes after ${String(Math.round(idleMs / 60_000))} ` +
        'minutes unused, when this turn ends, or with browser_close.',
      input: openInput.schema,
      inputJsonSchema: openInput.json,
      readOnly: false,
      effect: 'execute',
      tier: 4,
      gatedBy: 'host',
      target: (args) =>
        `open ${args.url ?? args.path ?? ''}${args.server === undefined ? '' : ` (server: ${args.server})`}`,
      async execute(context, args): Promise<AgentToolResult<unknown>> {
        const refusal = targetRefusal(args.url, args.path);
        if (refusal !== null) return { ok: false, reason: 'refused', message: refusal };
        const prepared = await prepare(context);
        if (!prepared.ok) return prepared;
        const { socket, network } = prepared.value;
        const ping = await request(context, socket, { op: 'ping' });
        if (!ping.ok) return ping;
        if (!ping.value.ok) {
          const key = sessionKey(context.session);
          const config = `${options.appFolder}/run/browser-${key}.json`;
          const stat = await hostCall(context, 'fs.stat', { path: config });
          const saved = await hostCall(context, 'fs.write', {
            path: config,
            content: JSON.stringify({
              socket,
              egress: network.egressSocket,
              idleMs,
              shotPrefix: `${options.appFolder}/screenshots/${key}-${Date.now().toString(36)}`,
            }),
            baseEtag: stat.ok ? stat.value.etag : null,
          });
          if (!saved.ok) return saved;
          const spawned = await hostCall(context, 'proc.spawn', {
            command: `node ${helper} daemon ${config}`,
            label: 'browser (agent session)',
          });
          if (!spawned.ok) return spawned;
        }
        const opened = await request(
          context,
          socket,
          {
            op: 'open',
            target: args.url !== undefined ? { kind: 'url', value: args.url } : { kind: 'file', value: args.path },
            ...(args.server === undefined ? {} : { server: args.server }),
            ...(args.server_port === undefined ? {} : { serverPort: args.server_port }),
            ...(args.viewport === undefined ? {} : { viewport: args.viewport }),
            settleMs: args.wait_ms ?? 300,
            ...(args.full_page === undefined ? {} : { fullPage: args.full_page }),
            ...(args.screenshot === undefined ? {} : { screenshot: args.screenshot }),
          },
          ping.value.ok ? 0 : 20_000,
        );
        if (!opened.ok) return opened;
        return answer(context, opened.value);
      },
    }),
    defineTool({
      name: 'browser_act',
      description:
        'Does one thing in the page browser_open opened, then answers with a screenshot (unless `screenshot: false`), ' +
        'the URL and title, and `console`: everything the page logged, its errors and refused requests SINCE THE LAST ' +
        'browser call. click / double_click / move: by `selector` (CSS), by `text` (the visible label) or by `x`,`y`. ' +
        'type: `text` into the focused field, or into `selector` after clicking it. press: `key` or `keys` one after ' +
        'another (Enter, Space, ArrowLeft, Escape, Tab, a, Control+a…). Games: key_down and key_up hold a key across ' +
        'calls; hold keeps `key`/`keys` down for `ms`; then frames (a burst of 2–9 screenshots `ms` apart, in one ' +
        'picture) shows the motion. scroll: `dy`/`dx` pixels, or to `selector`. wait: `ms`. wait_for: until ' +
        '`selector` or `text` shows (at most `ms`). viewport: another screen size. evaluate: a JavaScript ' +
        '`expression` in the page, its JSON value returned (read game state, check fonts with ' +
        '`document.fonts.check(…)`). console: only read what the page said. reload, back. If no page is open (the ' +
        'browser closed when a turn ended or after idling), it says so: call browser_open again.',
      input: actInput.schema,
      inputJsonSchema: actInput.json,
      readOnly: false,
      effect: 'execute',
      tier: 4,
      gatedBy: 'host',
      target: (args) =>
        [args.action, args.selector ?? args.text ?? args.key ?? args.keys?.join(' ') ?? args.expression ?? '']
          .join(' ')
          .trim()
          .slice(0, 300),
      async execute(context, args): Promise<AgentToolResult<unknown>> {
        const prepared = await prepare(context);
        if (!prepared.ok) return prepared;
        const { action, wait_ms: waitMs, full_page: fullPage, ...rest } = args;
        const acted = await request(context, prepared.value.socket, {
          op: 'act',
          ...rest,
          action,
          ...(waitMs === undefined ? {} : { settleMs: waitMs }),
          ...(fullPage === undefined ? {} : { fullPage }),
        });
        if (!acted.ok) return acted;
        if (notOpen(acted.value))
          return {
            ok: false,
            reason: 'refused',
            message:
              'no page is open: the browser closes when a turn ends or after it idles. Call browser_open (it starts a new one).',
          };
        return answer(context, acted.value);
      },
    }),
    defineTool({
      name: 'browser_close',
      description:
        'Closes this session’s browser and the dev server browser_open started with it. The next browser_open starts a fresh one.',
      input: closeInput.schema,
      inputJsonSchema: closeInput.json,
      readOnly: false,
      effect: 'execute',
      tier: 4,
      gatedBy: 'host',
      target: () => 'close the browser',
      async execute(context): Promise<AgentToolResult<unknown>> {
        const prepared = await prepare(context);
        if (!prepared.ok) return prepared;
        const closed = await request(context, prepared.value.socket, { op: 'close' });
        if (!closed.ok) return closed;
        return { ok: true, value: { closed: true, wasOpen: closed.value.ok } };
      },
    }),
  ]);
}

/** The folder's registered default: empty until a host builds its tools with `createBrowserTools`. */
export const toolset: ToolSet = defineToolSet('browser', () => []);
