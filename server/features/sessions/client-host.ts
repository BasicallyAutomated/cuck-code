/**
 * Client-hosted sessions (A2.3; `toolHost: 'client'`, the CLI's and the desktop app's local folders): the agent loop
 * runs here, its tools run on the person's own machine. Each tool call the runtime makes goes out on the reply's
 * stream as a `tool.request` event; the client's tool host runs it on its folder and posts the result back
 * (`submitCodeToolResult`), and the loop continues with it.
 *
 *  - The hub never touches those files: there is no server tool host, no checkpoint and no hunk review here (a
 *    restore is refused; a rewind finds no checkpoint and is refused too).
 *  - The CLIENT's host enforces the security model and asks its own user: where the server's gate would ask the
 *    person, the call goes to the client, whose host asks in the session's mode (./service.ts). In `plan`, a call
 *    that would change anything is refused here and never sent, whatever mode the client's host was left in.
 *  - What comes back is untrusted (file contents from someone's machine): it reaches the model only inside the
 *    untrusted envelope (../engine/model-port.ts), it is never logged, and a result is accepted only for a call this
 *    session is waiting on, from a person who can read the session.
 *  - A client that never answers ends the call after `CLIENT_TOOL_TIMEOUT_MS` (a `timeout` result the agent can
 *    explain), and Stop ends it at once.
 */
import type { Part, ToolHostPort } from '@cuckcode/agent-runtime';
import { randomUUID } from 'node:crypto';
import { TOOL_CATEGORIES } from '../../../packages/tool-host/src/protocol/tools.ts';
import { formatVersion, TOOL_PROTOCOL_VERSION } from '../../../packages/tool-host/src/protocol/version.ts';
import type { CodeToolHostKind } from '../../../src/api/contract/index.ts';
import type { AppServices } from '../../core/module.ts';
import type { LiveTurns } from './live.ts';
import { asOwner, type SessionOwner } from './store.ts';
import { TOOL_REQUEST_PART, type ToolRequestPart } from './tool-request.ts';

/** How long a client has to answer one tool call. */
export const CLIENT_TOOL_TIMEOUT_MS = 10 * 60_000;

type Result = Awaited<ReturnType<ToolHostPort['call']>>;

/** Where a session's tools run (`agent_sessions.tool_host`). */
export async function toolHostKindOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<CodeToolHostKind> {
  const row = await asOwner(services, owner, (db) =>
    db.selectFrom('agent_sessions').select('tool_host').where('id', '=', sessionId).executeTakeFirst(),
  );
  return row?.tool_host ?? 'server';
}

export async function markClientHosted(services: AppServices, owner: SessionOwner, sessionId: string): Promise<void> {
  await asOwner(services, owner, (db) =>
    db.updateTable('agent_sessions').set({ tool_host: 'client' }).where('id', '=', sessionId).execute(),
  );
}

/** The client's answer, checked: anything that is not the contract's shape is a failed call, never a success. */
function resultOf(value: unknown): Result {
  const record = (value ?? {}) as { ok?: unknown; output?: unknown; error?: { code?: unknown; message?: unknown } };
  if (record.ok === true && typeof record.output === 'object' && record.output !== null)
    return { ok: true, output: record.output } as unknown as Result;
  const code = typeof record.error?.code === 'string' ? record.error.code : 'internal';
  const message = typeof record.error?.message === 'string' ? record.error.message : 'the client sent no result';
  return { ok: false, error: { code, message } } as unknown as Result;
}

/**
 * The tool host of one reply of a client-hosted session: every call is a `tool.request` on `runKey`'s stream and
 * waits for `submitCodeToolResult`.
 */
export function clientToolHost(
  live: LiveTurns,
  runKey: string,
  sessionId: string,
  /** The session's mode now (a switch lands at the next call). */
  modeOf: () => Promise<string>,
  options: { readonly timeoutMs?: number; readonly newId?: () => string } = {},
): ToolHostPort {
  const timeoutMs = options.timeoutMs ?? CLIENT_TOOL_TIMEOUT_MS;
  const newId = options.newId ?? randomUUID;
  let mode: Parameters<ToolHostPort['setMode']>[0] = 'ask';
  return {
    hello: () =>
      Promise.resolve({
        protocol: formatVersion(TOOL_PROTOCOL_VERSION),
        host: { name: 'client', version: 'remote', os: 'unknown', root: '' },
        tools: [],
        limits: {},
        permissionMode: mode,
      } as unknown as Awaited<ReturnType<ToolHostPort['hello']>>),
    async call(call, { signal }) {
      // Plan changes nothing, whatever mode the client's host was left in: a call that would is never sent.
      const category = (TOOL_CATEGORIES as Readonly<Record<string, string>>)[call.tool] ?? 'execute';
      if (category !== 'read' && category !== 'session' && (await modeOf()) === 'plan')
        return resultOf({ ok: false, error: { code: 'permission_denied', message: 'plan mode changes nothing' } });
      const id = newId();
      const part: ToolRequestPart = {
        type: TOOL_REQUEST_PART,
        id,
        call: {
          id,
          tool: call.tool,
          input: call.input as Readonly<Record<string, unknown>>,
          protocol: formatVersion(TOOL_PROTOCOL_VERSION),
        },
      };
      return await new Promise<Result>((resolve) => {
        let settled = false;
        const finish = (result: Result): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal.removeEventListener('abort', stop);
          live.dropTool(id);
          resolve(result);
        };
        const stop = (): void => {
          finish(resultOf({ ok: false, error: { code: 'cancelled', message: 'the turn was stopped' } }));
        };
        const timer = setTimeout(() => {
          finish(
            resultOf({ ok: false, error: { code: 'timeout', message: 'the client did not answer the tool call' } }),
          );
        }, timeoutMs);
        timer.unref();
        if (signal.aborted) {
          stop();
          return;
        }
        signal.addEventListener('abort', stop, { once: true });
        live.waitTool(id, {
          sessionId,
          resolve: (value) => {
            finish(resultOf(value));
          },
        });
        live.emit(runKey, { type: 'part', turnId: runKey, part: part as unknown as Part });
      });
    },
    setMode(next) {
      mode = next;
      return Promise.resolve();
    },
    // The client's own host asks its user; nothing asks here.
    onPermissionRequest: () => () => undefined,
  };
}
