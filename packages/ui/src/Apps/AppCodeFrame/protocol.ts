/**
 * The code-app bridge protocol: the messages a code app's frame may send (the runtime script in ./frame-document.html speaks them), how the host
 * reads them, and what each may do. Pure functions, so every rule is unit-tested without a frame
 * (./protocol.test.ts) and proven again with real frames (./AppCodeFrame.browser.test.tsx).
 *
 * Trust: everything a frame sends is hostile input. The host (./AppCodeFrame.tsx) accepts a message only from its
 * own frame's window, parses it here (anything not on the channel is ignored; anything on it that is malformed is
 * answered `invalid`), checks the app's declared permissions BEFORE a handler runs, caps the requests in flight,
 * and never sends a handler's error text back (only a code).
 */
import { APP_QUOTAS, isHttpsOrigin, type AppPermissions } from '../../contract/index.ts';
import type { AppBridgeFetchResult, AppBridgeHandlers } from '../../types.ts';
import { SANDBOX_CHANNEL } from '../../Sandbox/SandboxFrame/lifecycle.ts';

/** Every bridge message carries this, both ways (a frame's other messages are not the host's business). */
export const BRIDGE_CHANNEL = SANDBOX_CHANNEL;

export const BRIDGE_LIMITS = {
  /** Requests a frame may have unanswered at once; more are refused `busy`. */
  inFlight: 8,
  /** Characters of a storage key. */
  key: 100,
  /** Characters of a question to the assistant. */
  prompt: 4_000,
  /** Characters of a URL to fetch. */
  url: 2_048,
  /** The tallest a frame may ask to be (CSS pixels); taller content scrolls inside it. */
  maxHeight: 4_000,
  /** The shortest it may ask to be. */
  minHeight: 120,
} as const;

/** A storage key: letters, digits and `._:-`, starting with a letter or digit. */
const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

export type BridgeErrorCode = 'permission_denied' | 'invalid' | 'busy' | 'failed';

/** One request a frame may make, after parsing. */
export type BridgeRequest =
  | { readonly id: number; readonly method: 'storage.get'; readonly key: string }
  | { readonly id: number; readonly method: 'storage.set'; readonly key: string; readonly value: string }
  | { readonly id: number; readonly method: 'storage.remove'; readonly key: string }
  | { readonly id: number; readonly method: 'storage.keys' }
  | { readonly id: number; readonly method: 'ai.ask'; readonly prompt: string }
  | { readonly id: number; readonly method: 'net.fetch'; readonly url: string };

export type BridgeMethod = BridgeRequest['method'];

export const BRIDGE_METHODS = [
  'storage.get',
  'storage.set',
  'storage.remove',
  'storage.keys',
  'ai.ask',
  'net.fetch',
] as const satisfies readonly BridgeMethod[];

/** What one message from a frame is. */
export type BridgeMessage =
  /** Not on the channel (or not even an object): not for the host; nothing is answered. */
  | { readonly kind: 'ignore' }
  /** The runtime is up (the frame's document is running). */
  | { readonly kind: 'ready' }
  /** The frame's document is going away (the app navigated its frame): the bridge ends. */
  | { readonly kind: 'leaving' }
  /** The content's height, clamped to BRIDGE_LIMITS. */
  | { readonly kind: 'resize'; readonly height: number }
  | { readonly kind: 'request'; readonly request: BridgeRequest }
  /** On the channel but malformed: answered `invalid` when it has a usable id, else dropped. */
  | { readonly kind: 'invalid'; readonly id: number | null };

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

const isKey = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= BRIDGE_LIMITS.key && KEY_PATTERN.test(value);

const textUpTo = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;

/** Reads one message a frame sent. */
export function parseBridgeMessage(data: unknown): BridgeMessage {
  if (!isRecord(data) || data['channel'] !== BRIDGE_CHANNEL) return { kind: 'ignore' };
  const method = data['method'];
  if (method === 'ready') return { kind: 'ready' };
  if (method === 'leaving') return { kind: 'leaving' };
  if (method === 'resize') {
    const height = data['height'];
    if (typeof height !== 'number' || !Number.isFinite(height)) return { kind: 'invalid', id: null };
    return {
      kind: 'resize',
      height: Math.round(Math.min(BRIDGE_LIMITS.maxHeight, Math.max(BRIDGE_LIMITS.minHeight, height))),
    };
  }
  const id = data['id'];
  if (!isId(id)) return { kind: 'invalid', id: null };
  const invalid: BridgeMessage = { kind: 'invalid', id };
  const params = data['params'];
  if (!isRecord(params)) return invalid;
  const only = (...keys: string[]): boolean => Object.keys(params).every((key) => keys.includes(key));
  switch (method) {
    case 'storage.get':
    case 'storage.remove':
      return isKey(params['key']) && only('key')
        ? { kind: 'request', request: { id, method, key: params['key'] } }
        : invalid;
    case 'storage.set':
      return isKey(params['key']) && textUpTo(params['value'], APP_QUOTAS.storageValue) && only('key', 'value')
        ? { kind: 'request', request: { id, method, key: params['key'], value: params['value'] } }
        : invalid;
    case 'storage.keys':
      return only() ? { kind: 'request', request: { id, method } } : invalid;
    case 'ai.ask':
      return textUpTo(params['prompt'], BRIDGE_LIMITS.prompt) && params['prompt'].trim() !== '' && only('prompt')
        ? { kind: 'request', request: { id, method, prompt: params['prompt'] } }
        : invalid;
    case 'net.fetch': {
      const url = params['url'];
      return textUpTo(url, BRIDGE_LIMITS.url) && only('url') && httpsOriginOf(url) !== null
        ? { kind: 'request', request: { id, method, url } }
        : invalid;
    }
    default:
      return invalid;
  }
}

/** The https origin of a URL without credentials, or null. */
export function httpsOriginOf(url: string): string | null {
  if (!URL.canParse(url)) return null;
  const parsed = new URL(url);
  if (parsed.username !== '' || parsed.password !== '') return null;
  return isHttpsOrigin(parsed.origin) ? parsed.origin : null;
}

/** Whether the app declared what the request needs (checked before any handler runs). */
export function isPermitted(request: BridgeRequest, permissions: AppPermissions): boolean {
  switch (request.method) {
    case 'storage.get':
    case 'storage.set':
    case 'storage.remove':
    case 'storage.keys':
      return permissions.storage;
    case 'ai.ask':
      return permissions.ai;
    case 'net.fetch': {
      const origin = httpsOriginOf(request.url);
      return origin !== null && permissions.fetchOrigins.includes(origin);
    }
  }
}

/** What a host sends back: the result, or an error code (never a message: the host's errors stay in the host). */
export type BridgeReply =
  | { readonly channel: typeof BRIDGE_CHANNEL; readonly id: number; readonly ok: true; readonly result: unknown }
  | {
      readonly channel: typeof BRIDGE_CHANNEL;
      readonly id: number;
      readonly ok: false;
      readonly error: { readonly code: BridgeErrorCode };
    };

export const replyOk = (id: number, result: unknown): BridgeReply => ({
  channel: BRIDGE_CHANNEL,
  id,
  ok: true,
  result,
});

export const replyError = (id: number, code: BridgeErrorCode): BridgeReply => ({
  channel: BRIDGE_CHANNEL,
  id,
  ok: false,
  error: { code },
});

/** A fetch answer the frame may see: status, type and text only. */
const fetchResult = (answer: AppBridgeFetchResult): AppBridgeFetchResult => ({
  status: answer.status,
  contentType: answer.contentType,
  body: answer.body,
});

/** Runs a permitted request on the handlers; its result is plain data (strings, null, a list, a fetch answer). */
export async function runBridgeRequest(request: BridgeRequest, handlers: AppBridgeHandlers): Promise<unknown> {
  switch (request.method) {
    case 'storage.get':
      return handlers.storageGet(request.key);
    case 'storage.set':
      await handlers.storageSet(request.key, request.value);
      return null;
    case 'storage.remove':
      await handlers.storageRemove(request.key);
      return null;
    case 'storage.keys':
      return [...(await handlers.storageKeys())];
    case 'ai.ask':
      return handlers.ask(request.prompt);
    case 'net.fetch':
      return fetchResult(await handlers.fetchUrl(request.url));
  }
}

/**
 * The host's whole answer to one message (after the source check): what to send back, if anything. `inFlight` is the
 * number of this frame's requests still unanswered. A refusal never calls a handler.
 */
export async function answerBridgeMessage(
  message: BridgeMessage,
  context: {
    readonly permissions: AppPermissions;
    readonly handlers: AppBridgeHandlers;
    readonly inFlight: number;
  },
): Promise<BridgeReply | null> {
  if (message.kind === 'invalid') return message.id === null ? null : replyError(message.id, 'invalid');
  if (message.kind !== 'request') return null;
  const { request } = message;
  if (context.inFlight >= BRIDGE_LIMITS.inFlight) return replyError(request.id, 'busy');
  if (!isPermitted(request, context.permissions)) return replyError(request.id, 'permission_denied');
  try {
    return replyOk(request.id, await runBridgeRequest(request, context.handlers));
  } catch {
    return replyError(request.id, 'failed');
  }
}
