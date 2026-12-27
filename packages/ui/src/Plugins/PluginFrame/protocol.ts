/**
 * The plugin bridge protocol: what a plugin's frame may ask the app (the plugin runtime in ./plugin-runtime.html speaks
 * it), how the host reads it, and what each request needs; and what the host may send a plugin (invocations of its
 * declared handlers, the view to draw, the theme). Pure functions, so every rule is unit-tested without a frame
 * (./protocol.test.ts) and proven again with real frames (./PluginFrame.browser.test.tsx).
 *
 * Trust: everything a frame sends is hostile input. The host (./PluginFrame.tsx, over SandboxFrame) accepts a message
 * only from its own frame's window and origin; this parses it (malformed → `invalid`), checks the manifest's declared
 * permissions BEFORE a handler runs (undeclared → `permission_denied`), caps the requests in flight (`busy`) and never
 * sends a handler's error text back. In the other direction it checks that what the host invokes was declared, and
 * strips from each payload what the plugin may not read.
 */
import { eventSpec, isEventType, PLUGIN_STORAGE_QUOTAS } from '../../contract/index.ts';
import type { PluginManifest, PluginPermission } from '../../contract/app-contract.generated.ts';
import type { PluginBridgeHandlers, PluginInvocationPoint } from '../../types.ts';
import { SANDBOX_CHANNEL } from '../../Sandbox/SandboxFrame/lifecycle.ts';

export const PLUGIN_BRIDGE_LIMITS = {
  /** Requests a frame may have unanswered at once; more are refused `busy`. */
  inFlight: 8,
  /** Characters of a storage key. */
  key: 100,
  /** Characters of a notice. */
  notice: 200,
  /** Characters a plugin may put in the composer at once. */
  composer: 4_000,
  /** A handler's result, as JSON characters; a bigger one is refused. */
  result: 20_000,
  /** How long an invocation may run before it counts as failed (ms). */
  invocationMs: 10_000,
} as const;

/** A storage key: letters, digits and `._:-`, starting with a letter or digit. */
const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

export type PluginBridgeErrorCode = 'permission_denied' | 'invalid' | 'busy' | 'failed';

/** One request a frame may make, after parsing. */
export type PluginRequest =
  | { readonly id: number; readonly method: 'storage.get'; readonly key: string }
  | { readonly id: number; readonly method: 'storage.set'; readonly key: string; readonly value: string }
  | { readonly id: number; readonly method: 'storage.remove'; readonly key: string }
  | { readonly id: number; readonly method: 'storage.keys' }
  | { readonly id: number; readonly method: 'ui.notify'; readonly text: string }
  | { readonly id: number; readonly method: 'ui.openPanel'; readonly panelId: string }
  | { readonly id: number; readonly method: 'composer.insert'; readonly text: string }
  | { readonly id: number; readonly method: 'context.conversation' };

export type PluginMethod = PluginRequest['method'];

/** What a plugin needs to have declared for each method (null: only that the target was declared). */
export const PLUGIN_METHOD_PERMISSIONS = {
  'storage.get': 'storage',
  'storage.set': 'storage',
  'storage.remove': 'storage',
  'storage.keys': 'storage',
  'ui.notify': 'notify',
  'ui.openPanel': null,
  'composer.insert': 'composer.write',
  'context.conversation': 'conversations.read',
} as const satisfies Readonly<Record<PluginMethod, PluginPermission | null>>;

/** What one message from a plugin's frame is (lifecycle messages are SandboxFrame's, read before this). */
export type PluginMessage =
  /** Not on the channel: not for the host; nothing is answered. */
  | { readonly kind: 'ignore' }
  | { readonly kind: 'request'; readonly request: PluginRequest }
  /** The answer to one of the host's invocations. */
  | {
      readonly kind: 'result';
      readonly invocation: number;
      readonly ok: boolean;
      readonly value: unknown;
    }
  /** On the channel but malformed: answered `invalid` when it has a usable id, else dropped. */
  | { readonly kind: 'invalid'; readonly id: number | null };

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

const isKey = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= PLUGIN_BRIDGE_LIMITS.key && KEY_PATTERN.test(value);

const textUpTo = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max && value.trim() !== '';

/** A result the host keeps: plain JSON data within the size cap, else nothing. */
function plainResult(value: unknown): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  if (value === undefined) return { ok: true, value: null };
  try {
    const text = JSON.stringify(value);
    if (text.length > PLUGIN_BRIDGE_LIMITS.result) return { ok: false };
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

/** Reads one message a plugin's frame sent. */
export function parsePluginMessage(data: unknown): PluginMessage {
  if (!isRecord(data) || data['channel'] !== SANDBOX_CHANNEL) return { kind: 'ignore' };
  const method = data['method'];
  if (method === 'invoke.result') {
    const invocation = data['invocation'];
    if (!isId(invocation) || typeof data['ok'] !== 'boolean') return { kind: 'invalid', id: null };
    const result = data['ok'] ? plainResult(data['value']) : { ok: false as const };
    return result.ok
      ? { kind: 'result', invocation, ok: true, value: result.value }
      : { kind: 'result', invocation, ok: false, value: null };
  }
  const id = data['id'];
  if (!isId(id)) return { kind: 'invalid', id: null };
  const invalid: PluginMessage = { kind: 'invalid', id };
  const params = data['params'];
  if (!isRecord(params)) return invalid;
  const only = (...keys: string[]): boolean => Object.keys(params).every((key) => keys.includes(key));
  switch (method) {
    case 'storage.get':
    case 'storage.remove':
      return isKey(params['key']) && only('key')
        ? { kind: 'request', request: { id, method, key: params['key'] } }
        : invalid;
    case 'storage.set': {
      const value = params['value'];
      return isKey(params['key']) &&
        typeof value === 'string' &&
        value.length <= PLUGIN_STORAGE_QUOTAS.value &&
        only('key', 'value')
        ? { kind: 'request', request: { id, method, key: params['key'], value } }
        : invalid;
    }
    case 'storage.keys':
    case 'context.conversation':
      return only() ? { kind: 'request', request: { id, method } } : invalid;
    case 'ui.notify':
      return textUpTo(params['text'], PLUGIN_BRIDGE_LIMITS.notice) && only('text')
        ? { kind: 'request', request: { id, method, text: params['text'] } }
        : invalid;
    case 'composer.insert':
      return textUpTo(params['text'], PLUGIN_BRIDGE_LIMITS.composer) && only('text')
        ? { kind: 'request', request: { id, method, text: params['text'] } }
        : invalid;
    case 'ui.openPanel':
      return typeof params['panelId'] === 'string' && params['panelId'].length <= 64 && only('panelId')
        ? { kind: 'request', request: { id, method, panelId: params['panelId'] } }
        : invalid;
    default:
      return invalid;
  }
}

/** Whether the manifest allows the request (checked before any handler runs). */
export function isPluginPermitted(request: PluginRequest, manifest: PluginManifest): boolean {
  if (request.method === 'ui.openPanel') {
    return (manifest.contributes.panels ?? []).some((panel) => panel.id === request.panelId);
  }
  return manifest.permissions.includes(PLUGIN_METHOD_PERMISSIONS[request.method]);
}

/** What the host sends back: the result, or an error code (never a message: the host's errors stay in the host). */
export type PluginBridgeReply =
  | { readonly channel: typeof SANDBOX_CHANNEL; readonly id: number; readonly ok: true; readonly result: unknown }
  | {
      readonly channel: typeof SANDBOX_CHANNEL;
      readonly id: number;
      readonly ok: false;
      readonly error: { readonly code: PluginBridgeErrorCode };
    };

const replyOk = (id: number, result: unknown): PluginBridgeReply => ({
  channel: SANDBOX_CHANNEL,
  id,
  ok: true,
  result,
});

const replyError = (id: number, code: PluginBridgeErrorCode): PluginBridgeReply => ({
  channel: SANDBOX_CHANNEL,
  id,
  ok: false,
  error: { code },
});

/** Runs a permitted request on the handlers; its result is plain data. */
export async function runPluginRequest(request: PluginRequest, handlers: PluginBridgeHandlers): Promise<unknown> {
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
    case 'ui.notify':
      await handlers.notify(request.text);
      return null;
    case 'ui.openPanel':
      handlers.openPanel(request.panelId);
      return null;
    case 'composer.insert':
      return handlers.insertIntoComposer(request.text);
    case 'context.conversation': {
      const conversation = handlers.conversation();
      return conversation === null ? null : { id: conversation.id, title: conversation.title };
    }
  }
}

/**
 * The host's answer to one request message: what to send back. `inFlight` is the number of this frame's requests
 * still unanswered. A refusal never calls a handler.
 */
export async function answerPluginRequest(
  message: Extract<PluginMessage, { readonly kind: 'request' | 'invalid' }>,
  context: {
    readonly manifest: PluginManifest;
    readonly handlers: PluginBridgeHandlers;
    readonly inFlight: number;
  },
): Promise<PluginBridgeReply | null> {
  if (message.kind === 'invalid') return message.id === null ? null : replyError(message.id, 'invalid');
  const { request } = message;
  if (context.inFlight >= PLUGIN_BRIDGE_LIMITS.inFlight) return replyError(request.id, 'busy');
  if (!isPluginPermitted(request, context.manifest)) return replyError(request.id, 'permission_denied');
  try {
    return replyOk(request.id, await runPluginRequest(request, context.handlers));
  } catch {
    return replyError(request.id, 'failed');
  }
}

// ── The host → plugin direction ──────────────────────────────────────────────────────────────────────

/**
 * What the host may invoke, and with what: a declared contribution, and a payload stripped to what the plugin may
 * read. Null: the plugin did not declare it (or may not receive it), and nothing is sent.
 */
export function scopeInvocation(
  manifest: PluginManifest,
  point: PluginInvocationPoint,
  id: string,
  payload: unknown,
): { readonly payload: unknown } | null {
  const { contributes, permissions } = manifest;
  switch (point) {
    case 'command':
      return (contributes.commands ?? []).some((entry) => entry.id === id) ? { payload: {} } : null;
    case 'tool': {
      if (!(contributes.tools ?? []).some((entry) => entry.name === id)) return null;
      return { payload: isRecord(payload) ? payload : {} };
    }
    case 'messageAction': {
      const action = (contributes.messageActions ?? []).find((entry) => entry.id === id);
      if (action === undefined) return null;
      const message = isRecord(payload) && isRecord(payload['message']) ? payload['message'] : null;
      if (message === null) return { payload: {} };
      const role = message['role'] === 'assistant' ? 'assistant' : 'user';
      if (action.roles !== undefined && !action.roles.includes(role)) return null;
      return {
        payload: {
          message: {
            id: String(message['id']),
            role,
            ...(permissions.includes('messages.read') && typeof message['text'] === 'string'
              ? { text: message['text'] }
              : {}),
          },
        },
      };
    }
    case 'event': {
      if (!isEventType(id) || !(manifest.events ?? []).includes(id)) return null;
      const spec = eventSpec(id);
      if (!spec.plugins) return null;
      if (spec.pluginPermission !== undefined && !permissions.includes(spec.pluginPermission)) return null;
      return { payload };
    }
  }
}

/** The invocation message the host posts (SandboxFrame's port adds the channel). */
export const invocationMessage = (invocation: number, point: PluginInvocationPoint, id: string, payload: unknown) => ({
  type: 'invoke',
  invocation,
  point,
  id,
  payload,
});
