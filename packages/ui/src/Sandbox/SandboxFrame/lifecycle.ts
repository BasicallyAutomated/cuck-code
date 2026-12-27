/**
 * The sandbox's own messages, shared by every bridge that runs in it (the code-app bridge, packages/ui/src/Apps/AppCodeFrame;
 * the plugin bridge, packages/ui/src/Plugins/PluginFrame): the channel every message carries both ways, and the lifecycle the
 * runtime in the frame reports — up (`ready`), going away (`leaving`), its content's height (`resize`). What else a
 * frame may say is its bridge's business (SandboxFrame hands it on).
 *
 * Trust: everything a frame sends is hostile input; this only reads the three lifecycle shapes.
 */

/** Every message of the apps sandbox carries this, both ways (the runtime script in the frame speaks it). */
export const SANDBOX_CHANNEL = 'app-bridge/1';

/** The heights a frame may ask for (CSS pixels); taller content scrolls inside it. */
export const SANDBOX_HEIGHT = { min: 120, max: 4_000 } as const;

export type SandboxLifecycle =
  | { readonly kind: 'ready' }
  | { readonly kind: 'leaving' }
  | { readonly kind: 'resize'; readonly height: number }
  /** Not a lifecycle message (another channel, or a request for the bridge). */
  | { readonly kind: 'other' };

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether a message is on the sandbox channel at all. */
export const onSandboxChannel = (data: unknown): data is Readonly<Record<string, unknown>> =>
  isRecord(data) && data['channel'] === SANDBOX_CHANNEL;

/** Reads a lifecycle message; a malformed `resize` is `other` (its bridge answers it as invalid, or drops it). */
export function parseSandboxLifecycle(data: unknown): SandboxLifecycle {
  if (!onSandboxChannel(data)) return { kind: 'other' };
  const method = data['method'];
  if (method === 'ready') return { kind: 'ready' };
  if (method === 'leaving') return { kind: 'leaving' };
  if (method === 'resize') {
    const height = data['height'];
    if (typeof height !== 'number' || !Number.isFinite(height)) return { kind: 'other' };
    return { kind: 'resize', height: Math.round(Math.min(SANDBOX_HEIGHT.max, Math.max(SANDBOX_HEIGHT.min, height))) };
  }
  return { kind: 'other' };
}
