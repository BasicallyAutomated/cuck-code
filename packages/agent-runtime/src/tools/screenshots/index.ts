/**
 * The `screenshots` folder (A2c.2): `screenshot_page` lets the agent SEE a web page it is building. A headless Chromium
 * in a browser-image sandbox (the catalogue's `playwright-1.55`) loads a page and the picture reaches the model the way
 * `read_image` does: as an image part, with no base64 in the result text.
 *
 * The page is served inside the SAME sandbox (a dev server the agent started, or a file in the project). The tool
 * refuses any URL that is not this machine's own loopback, and it runs only when the session's tool host says it is a
 * sandbox or a leased machine (the same rule as written tools): never in the hub's own process, where a browser
 * would sit beside the hub's secrets and network. What the PAGE loads from elsewhere (its fonts, a CDN's library)
 * goes only through the project's egress proxy (`network`, 2026-11-29; ../browser/core.ts): the page-asset hosts by
 * GET and HEAD, whatever the project's Internet settings allow, every request written down. To use a page over
 * several steps (click, type, play), the browser tools (../browser/) keep one open.
 *
 * On a worker (A3.23; DESIGN § Previews: "for game tests, the agent watches a worker's screen"), `screen: true` takes
 * the worker's OWN screen instead of a page: protocol 1.3 `screen.capture` through the lease the session holds
 * (`workerScreen`, supplied by the server). No lease on a worker, a worker that does not share its screen, or one with
 * no display: refused, with the reason. That branch is decided by the runtime's gate under the session's mode (an
 * action, as a command on the worker is), never waved through as a host-gated call that the host never sees.
 */
import type { HostInfo } from '@cuckcode/tool-host/protocol';
import { ensureFile } from '../shared/ensure-file.ts';
import { hostCall } from '../shared/host-call.ts';
import { f, object } from '../shared/schema.ts';
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';
import { HELPER_SOURCE, helperPath } from './helper.ts';
import { isAppFolder } from '../instructions/index.ts';
import type { PageNetworkPort } from '../browser/index.ts';

export const VIEWPORTS = {
  desktop: { width: 1280, height: 800, mobile: false },
  laptop: { width: 1440, height: 900, mobile: false },
  tablet: { width: 768, height: 1024, mobile: true },
  phone: { width: 390, height: 844, mobile: true },
  'phone-landscape': { width: 844, height: 390, mobile: true },
} as const;
export type ViewportName = keyof typeof VIEWPORTS;
const VIEWPORT_NAMES = Object.keys(VIEWPORTS) as ViewportName[];

const RUN_TIMEOUT_MS = 60_000;
/** The scales a picture too big to send is taken again at. */
const TOO_LARGE_RETRY_SCALES = [0.5, 0.25];
const LOOPBACK_HOST = /^(localhost|\[::1\]|127(\.\d{1,3}){3})$/;

/** A worker screenshot, as the server's port answers it. */
export type WorkerScreenAnswer =
  | {
      readonly ok: true;
      readonly mediaType: 'image/png' | 'image/jpeg';
      readonly width: number;
      readonly height: number;
      readonly data: Uint8Array;
    }
  | { readonly ok: false; readonly reason: string; readonly error: string };

/** The worker screen of the session's lease (null: the session holds no lease on a connected worker). */
export interface WorkerScreenPort {
  capture(
    sessionId: string,
    order: { readonly display?: number; readonly maxEdge?: number },
  ): Promise<WorkerScreenAnswer | null>;
}

export interface ScreenshotToolOptions {
  /** True only for a sandbox or a leased machine; false for the hub's own process or anything unknown. */
  readonly isSandboxHost: (host: HostInfo) => boolean;
  /** The session's worker screen (A3.23); absent: `screen: true` is refused. */
  readonly workerScreen?: WorkerScreenPort;
  /**
   * The project folder of the app that hosts the runtime (`.acmecode`, the brand's `appFolderOf`): the helper is
   * written to `<appFolder>/tools/` and pictures saved under `<appFolder>/screenshots/`. The runtime never names a
   * product.
   */
  readonly appFolder: string;
  /** The session's page network (absent: nothing but loopback loads). */
  readonly network?: PageNetworkPort;
}

/** The longest edge sent to the model by default (a model reads a 1600 px picture as well as a 4K one). */
const SCREEN_MAX_EDGE = 1600;

/** Base64 of the bytes, without Node's Buffer (this package runs in a browser too). */
function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.byteLength; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

/** `screen: true`: the session's worker's own screen through its lease, or why not. */
async function workerScreenshot(
  port: WorkerScreenPort | undefined,
  sessionId: string,
  display: number | undefined,
): Promise<AgentToolResult<unknown>> {
  if (port === undefined) return { ok: false, reason: 'refused', message: 'this session cannot reach a worker screen' };
  const shot = await port.capture(sessionId, {
    maxEdge: SCREEN_MAX_EDGE,
    ...(display === undefined ? {} : { display }),
  });
  if (shot === null)
    // check:lease
    return {
      ok: false,
      reason: 'refused',
      message: "this session holds no lease on a connected worker; a worker's screen is reached only through a lease",
    };
  if (!shot.ok)
    return { ok: false, reason: 'refused', message: `the worker took no screenshot (${shot.reason}): ${shot.error}` };
  const data = base64(shot.data);
  return {
    ok: true,
    value: {
      screen: true,
      mediaType: shot.mediaType,
      width: shot.width,
      height: shot.height,
      size: shot.data.byteLength,
      image: { mediaType: shot.mediaType, data },
    },
  };
}

/** Why a target is refused, or null. A URL must be this machine's own loopback; a file must stay inside the project. */
export function targetRefusal(url: string | undefined, file: string | undefined): string | null {
  if ((url === undefined) === (file === undefined)) return 'give exactly one of url and path';
  if (file !== undefined) {
    const parts = file.split(/[\\/]/);
    if (file.startsWith('/') || /^[a-zA-Z]:/.test(file) || parts.includes('..'))
      // check:path
      return 'path: a file inside the project, relative to its root';
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(url ?? '');
  } catch {
    return 'url: not a URL';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'url: only http or https';
  if (parsed.username !== '' || parsed.password !== '') return 'url: credentials in a URL are refused';
  if (!LOOPBACK_HOST.test(parsed.hostname))
    // check:loopback
    return `url: only this sandbox's own loopback (localhost, 127.x, [::1]) is reachable, not ${parsed.hostname}; sandboxes have no network, serve the page inside this one`;
  return null;
}

const input = object({
  screen: f
    .boolean(
      "Take the leased WORKER's own screen (a game or desktop app running there) instead of a page; needs a lease on a worker that shares its screen.",
    )
    .optional(),
  display: f.integer('With screen: which display (0 = the primary).', { min: 0, max: 16 }).optional(),
  url: f
    .string('A page served inside this sandbox: http://localhost:<port>/… (or 127.0.0.1). Anything else is refused.', {
      min: 1,
      max: 2000,
    })
    .optional(),
  path: f.string('Or an HTML file in the project, relative to its root.', { min: 1, max: 4096 }).optional(),
  viewport: f
    .enum(
      'Screen size: desktop 1280x800, laptop 1440x900, tablet 768x1024, phone 390x844 (portrait, mobile), phone-landscape. Default desktop.',
      VIEWPORT_NAMES,
    )
    .optional(),
  full_page: f
    .boolean('Capture the whole scrollable page, not just the first screen (capped at 16000 px tall).')
    .optional(),
  wait_ms: f
    .integer('Extra time to let animations and late scripts settle after load, in ms (default 300).', {
      min: 0,
      max: 10_000,
    })
    .optional(),
});

export function createScreenshotTools(options: ScreenshotToolOptions): ToolSet {
  if (!isAppFolder(options.appFolder)) throw new Error(`not an app folder: ${options.appFolder}`);
  const helper = helperPath(options.appFolder);
  let counter = 0;
  return defineToolSet('screenshots', () => [
    defineTool({
      name: 'screenshot_page',
      description:
        'Takes ONE screenshot of a web page with a real headless browser (Chromium, in this session’s sandbox) and ' +
        'returns the picture for you to see, plus its pixel ' +
        `size and where it was saved (${options.appFolder}/screenshots/). Use it` +
        " to check a UI you are building, right where you build it: it runs on this session's own machine, so never " +
        'copy or deploy a page to another machine to see it. To click, type, press keys or play a game, use ' +
        'browser_open and browser_act instead (the same browser, kept open). Give `path` (an HTML file in the ' +
        'project: it is served from a private local server, so modules, fetches and 3D models load as they will once ' +
        'hosted) or a loopback `url` (http://localhost:PORT/… of a dev server you started; in a sandbox without the ' +
        'internet each command has its own loopback, so use `path`, or browser_open with `server`). Any other URL is ' +
        'refused. The page may load fonts and libraries from the page-asset hosts (fonts.googleapis.com, ' +
        'fonts.gstatic.com, unpkg.com, cdn.jsdelivr.net, cdnjs.cloudflare.com, esm.sh, cdn.skypack.dev; GET only) ' +
        "and what the project's Internet settings allow, through the project's egress proxy. Viewports: desktop, " +
        'laptop, tablet, phone (portrait), phone-landscape; `full_page` captures the whole ' +
        'scroll height. It waits for the load event, then `wait_ms`; a page that never loads fails with the reason. ' +
        "Read `pageProblems` with the picture: the page's console errors, uncaught exceptions, files that did not " +
        'load and requests the proxy refused (a blank area or a fallback font is usually one of them). ' +
        "With `screen: true` it instead shows the leased worker's own screen (for game tests), through the session's lease.",
      input: input.schema,
      inputJsonSchema: input.json,
      readOnly: false,
      effect: 'execute',
      tier: 4,
      gatedBy: 'host',
      // A page is one tool-host command (`cmd.run`), which the host's gate decides. The worker's screen never reaches
      // the host: it is captured through the session's lease by the server, so the runtime's gate decides it under the
      // session's mode, like a command on that worker (a lease is where the picture comes from, not the person's yes
      // to send it to the model): Ask and Auto-edit ask, Auto asks its reviewer, Plan refuses, Bypass runs.
      gatedByOf: (args) => (args.screen === true ? 'runtime' : 'host'),
      target: (args) => (args.screen === true ? 'screen' : (args.url ?? args.path ?? '')),
      async execute(context, args): Promise<AgentToolResult<unknown>> {
        if (args.screen === true) return workerScreenshot(options.workerScreen, context.session.id, args.display);
        const host = context.ports.toolHost;
        if (host === null)
          return {
            ok: false,
            reason: 'refused',
            message:
              'this conversation has no project, so it has no browser: screenshots run in a project session’s sandbox',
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
        const refusal = targetRefusal(args.url, args.path);
        if (refusal !== null) return { ok: false, reason: 'refused', message: refusal };

        const written = await ensureFile(context, helper, HELPER_SOURCE);
        if (!written.ok) return written;

        const viewport = VIEWPORTS[args.viewport ?? 'desktop'];
        counter += 1;
        const out = `${options.appFolder}/screenshots/${context.session.id.replace(/[^a-zA-Z0-9_-]/g, '')}-${String(counter)}.png`;
        const network = await options.network?.forSession(context.session);
        const capture = async (scale: number): Promise<AgentToolResult<unknown> | null> => {
          const ran = await hostCall(context, 'cmd.run', {
            command: `node ${helper}`,
            stdin: JSON.stringify({
              target: args.url !== undefined ? { kind: 'url', value: args.url } : { kind: 'file', value: args.path },
              egress: network?.egressSocket ?? null,
              out,
              ...viewport,
              fullPage: args.full_page === true,
              settleMs: args.wait_ms ?? 300,
              timeoutMs: RUN_TIMEOUT_MS - 5000,
              scale,
            }),
            timeoutMs: RUN_TIMEOUT_MS,
          });
          if (!ran.ok) return ran;
          if (ran.value.exitCode !== 0)
            return {
              ok: false,
              reason: 'failed',
              message: `the browser run ended (${ran.value.termination}, exit ${String(ran.value.exitCode)}): ${ran.value.stderr.slice(-1500)}`,
            };
          stdout = ran.value.stdout;
          return null;
        };
        let stdout = '';
        const failed = await capture(1);
        if (failed !== null) return failed;
        let read = await hostCall(context, 'fs.readImage', { path: out });
        // A tall page's picture can be too big to send: take it again at half size, then a quarter, before giving up.
        for (const scale of TOO_LARGE_RETRY_SCALES) {
          if (read.ok || !read.message.startsWith('too_large')) break;
          const again = await capture(scale);
          if (again !== null) return again;
          read = await hostCall(context, 'fs.readImage', { path: out });
        }
        if (!read.ok)
          return read.message.startsWith('too_large')
            ? {
                ...read,
                message: `${read.message}; even at a quarter of its size. Use full_page=false, a smaller viewport, or open the page with browser_open and look at the part you need`,
              }
            : read;
        const { path, mediaType, data, width, height, size, scaled } = read.value;
        const problems = pageProblems(stdout);
        return {
          ok: true,
          value: {
            path,
            mediaType,
            width,
            height,
            size,
            scaled,
            viewport: args.viewport ?? 'desktop',
            ...(problems.length === 0 ? {} : { pageProblems: problems }),
            image: { mediaType, data },
          }, // check:image
        };
      },
    }),
  ]);
}

/** The page's problems the helper printed (its last stdout line), or none. */
export function pageProblems(stdout: string): string[] {
  const last = stdout.trim().split('\n').at(-1) ?? '';
  try {
    const parsed = JSON.parse(last) as { readonly problems?: unknown };
    return Array.isArray(parsed.problems)
      ? parsed.problems.filter((entry): entry is string => typeof entry === 'string').slice(0, 20)
      : [];
  } catch {
    return [];
  }
}

/** The folder's registered default: empty until a host builds its tools with `createScreenshotTools`. */
export const toolset: ToolSet = defineToolSet('screenshots', () => []);
