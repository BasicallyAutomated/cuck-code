/**
 * Screenshots from a worker (A3.23): the worker's `onScreen` (packages/tool-host/src/wire/worker-side.ts). The
 * machine's person decides: without `--allow-screen` every request is `denied`, whatever the hub's rules say, and the
 * worker does not announce `screen.capture` at all. The picture itself is the Node host's
 * (packages/tool-host/src/node/screen.ts).
 */
import { captureScreen } from '../../../tool-host/src/node/screen.ts';
import type { ScreenCaptureMessage } from '../../../tool-host/src/protocol/worker-frames.ts';
import type { WorkerScreenShot } from '../../../tool-host/src/wire/worker-side.ts';
import { say } from '../copy.ts';

export function screenHandler(options: {
  readonly allow: boolean;
  readonly env: Readonly<Record<string, string | undefined>>;
}) {
  return async (order: ScreenCaptureMessage): Promise<WorkerScreenShot> => {
    if (!options.allow) return { ok: false, reason: 'denied', error: say('worker.screenDenied') };
    const shot = await captureScreen({
      env: options.env,
      ...(order.display === undefined ? {} : { display: order.display }),
      ...(order.maxEdge === undefined ? {} : { maxEdge: order.maxEdge }),
    });
    if (shot.ok) return shot;
    if (shot.reason === 'no_display') return { ...shot, error: say('worker.screenNoDisplay') };
    return { ...shot, error: say('worker.screenFailed', { reason: shot.error }) };
  };
}
