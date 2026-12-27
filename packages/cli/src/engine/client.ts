/**
 * An SDK client for the app folder's engine (L.10): HTTP to `http://127.0.0.1:<port>` with the launch token as its
 * bearer, the same way the desktop app's webview reaches it (src/api/worker/local-engine.ts), whether this process
 * holds the engine or attached to another launcher's.
 */
import { createClient, httpTransport, type SdkClient, type SdkLogger } from '../../../sdk/src/index.ts';
import { localEngineBase } from '../../../../src/api/worker/local-engine.ts';
import { SESSION_WRITER_HEADER, SESSION_WRITER_VARIABLE } from '../../../../src/api/contract/session-terminal.ts';
import { envName } from '../brand.ts';
import type { AppEngine } from './open.ts';

export async function engineClient(
  engine: AppEngine,
  logger?: SdkLogger,
  env: Readonly<Record<string, string | undefined>> = {},
): Promise<SdkClient> {
  const init = { baseUrl: engine.url, token: engine.attach.token };
  const baseUrl = localEngineBase(init);
  if (baseUrl === null) throw new Error('the attach file names no loopback engine');
  const writer = writerFetch(env);
  const transport = await httpTransport({
    baseUrl,
    token: init.token,
    ...(logger === undefined ? {} : { logger }),
    ...(writer === null ? {} : { fetch: writer }),
  });
  return createClient(transport);
}

/**
 * Started by the app in terminal mode (server/features/sessions/terminal/cuck.ts): every request names this terminal
 * as the session's one writer, with the secret the app put in the environment. Null when it did not.
 */
export function writerFetch(
  env: Readonly<Record<string, string | undefined>>,
): ((input: URL, init: RequestInit) => Promise<Response>) | null {
  const writer = env[envName(SESSION_WRITER_VARIABLE)] ?? '';
  if (writer === '') return null;
  return (input, init) => {
    const headers = new Headers(init.headers);
    headers.set(SESSION_WRITER_HEADER, writer);
    return fetch(input, { ...init, headers });
  };
}
