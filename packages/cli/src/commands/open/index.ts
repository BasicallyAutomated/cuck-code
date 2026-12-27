/**
 * `cuck open`: the whole app in this computer's own browser, on every system the command runs on. It takes the app
 * folder's one engine (booting it, or attaching to the one the desktop app, `cuck serve` or another terminal runs) and
 * puts the LAN page's gateway in front of it, in this process, on the loopback only:
 *
 *  - never the network page: nothing here reads or writes its choices (`lan.json`), so opening the app here never
 *    turns it on for the network, and closing this turns nothing off;
 *  - no password, because only this computer's browser reaches it, and only through its own page
 *    (server/core/lan/local-page.ts refuses what another web site sends);
 *  - plain HTTP: it never leaves the computer, and browsers treat 127.0.0.1 as a secure page without a certificate.
 */
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { webSecurityHeaders } from '../../../../../config/csp.ts';
import { probeAttach } from '../../../../../server/core/app-folder/engine.ts';
import { createGateway } from '../../../../../server/core/lan/gateway.ts';
import { createPreviewOrigin } from '../../../../../server/core/lan/preview.ts';
import { APP_NAME } from '../../brand.ts';
import { sayEngine } from '../../engine/copy.ts';
import { closeEngine, openEngine, type OpenEngineOptions } from '../../engine/open.ts';
import { CliError, EXIT, type ExitCode } from '../../exit.ts';
import type { MainIo } from '../../main.ts';
import { sayServe } from '../serve/copy.ts';
import { resolveWebRoot, untilStopped } from '../serve/index.ts';

const HOST = '127.0.0.1';
/** Beside the network page's own ports (47800 to 47803), so both can run; taken, any free port does. */
export const OPEN_PORT = 47_810;
export const OPEN_PREVIEW_PORT = 47_811;
const ENGINE_CHECK_MS = 5_000;

export type OpenDeps = Omit<OpenEngineOptions, 'env'> & {
  readonly ports?: readonly [number, number];
  /** Shows the page (the proof hears the address; default: the person's browser). */
  readonly show?: (url: string) => void;
};

/** The system's own "open this address" command. */
export function browserCommand(
  url: string,
  platform: NodeJS.Platform = process.platform,
): readonly [string, readonly string[]] {
  if (platform === 'darwin') return ['open', [url]];
  if (platform === 'win32') return ['rundll32', ['url.dll,FileProtocolHandler', url]];
  return ['xdg-open', [url]];
}

function showInBrowser(url: string): void {
  const [command, args] = browserCommand(url);
  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  // No browser here (a box with no screen): the address is printed, which is all it needs.
  child.on('error', () => undefined);
  child.unref();
}

interface Listener {
  listen(host: string, port: number): Promise<number>;
  close(): Promise<void>;
}

/** Listens on `port`, or on any free one when another program has it. A failed listener is spent, so each try is new. */
async function listenNear<T extends Listener>(make: () => T, port: number): Promise<{ server: T; port: number }> {
  const first = make();
  try {
    return { server: first, port: await first.listen(HOST, port) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
    const second = make();
    return { server: second, port: await second.listen(HOST, 0) };
  }
}

/** Resolves once the engine another launcher runs stops answering twice in a row. */
function untilGone(alive: () => Promise<boolean>): { readonly gone: Promise<void>; stop(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let missed = 0;
  const gone = new Promise<void>((resolve) => {
    const look = async (): Promise<void> => {
      missed = (await alive().catch(() => false)) ? 0 : missed + 1;
      if (missed >= 2) resolve();
      else timer = setTimeout(() => void look(), ENGINE_CHECK_MS);
    };
    timer = setTimeout(() => void look(), ENGINE_CHECK_MS);
  });
  return {
    gone,
    stop: () => {
      clearTimeout(timer);
    },
  };
}

function flagsOf(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      strict: true,
      options: {
        help: { type: 'boolean', short: 'h', default: false },
        'no-browser': { type: 'boolean', default: false },
        'web-root': { type: 'string' },
      },
    }).values;
  } catch (error) {
    throw new CliError(EXIT.usage, error instanceof Error ? error.message : String(error));
  }
}

export async function openMain(argv: readonly string[], io: MainIo, deps: OpenDeps = {}): Promise<ExitCode> {
  const flags = flagsOf(argv);
  if (flags.help) {
    io.stdout.write(`${sayServe('help.open')}\n`);
    return EXIT.ok;
  }
  const webRoot = await resolveWebRoot(io.env, flags['web-root']);
  if (webRoot === null) throw new CliError(EXIT.failed, sayServe('open.noWebRoot'));
  const { ports = [OPEN_PORT, OPEN_PREVIEW_PORT], show = showInBrowser, ...engineOptions } = deps;
  const engine = await openEngine({ ...engineOptions, env: io.env });
  // Before anything is said, as `cuck serve` does: a stop in that window still closes the engine it holds.
  const stopped = untilStopped(io.signal);
  const watch = engine.role === 'attached' ? untilGone(() => probeAttach(engine.attach)) : null;
  const closing: (() => Promise<void>)[] = [];
  let lost: boolean;
  try {
    const preview = await listenNear(() => createPreviewOrigin({ engineUrl: engine.url }), ports[1]);
    closing.push(() => preview.server.close());
    const page = await listenNear(
      () =>
        createGateway({
          engineUrl: engine.url,
          engineToken: engine.attach.token,
          webRoot,
          passwordHash: () => null,
          appName: APP_NAME,
          previewOrigin: () => `http://${HOST}:${String(preview.port)}`,
          pageHeaders: (previewOrigin) => webSecurityHeaders({ previewOrigin }),
          thisComputerOnly: true,
        }),
      ports[0],
    );
    closing.push(() => page.server.close());
    const url = `http://${HOST}:${String(page.port)}/`;
    io.stdout.write(`${sayServe(engine.role === 'attached' ? 'open.attached' : 'open.at', { url })}\n`);
    if (!flags['no-browser']) show(url);
    lost = await Promise.race([stopped.then(() => false), ...(watch === null ? [] : [watch.gone.then(() => true)])]);
  } finally {
    watch?.stop();
    await Promise.all(closing.map((close) => close()));
    await closeEngine(engine);
  }
  if (lost) throw new CliError(EXIT.failed, sayEngine('errors.engineGone', { message: sayServe('open.lost') }));
  io.stdout.write(`${sayServe('serve.stopped')}\n`);
  return EXIT.ok;
}
