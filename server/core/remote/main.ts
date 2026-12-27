/**
 * The desktop app's link to a server running this app, as the processes src-tauri/src/remote.rs starts with the app's own
 * Node (docs/recipes/connect-the-desktop-app-to-a-server.md). One entry, four roles, by its first argument:
 *
 *  - `probe`: the server's certificate fingerprint (`remote-probe fingerprint=<hex>`), nothing written to it.
 *  - `sign-in`: the password from stdin (read to its end, never echoed), a sign-in over the pinned connection, and
 *    the session the server answers written to the session file (`remote-sign-in ok` or `remote-sign-in error=<code>`).
 *  - `sign-out`: the session ended on the server (best effort) and the file removed (`remote-sign-out done`).
 *  - none: the relay (./relay.ts), in place of the local engine: `engine-ready port=<n>` once it listens, the way the
 *    engine says it, then `relay-state <state>` whenever what it sees changes. Its stdin is the app's lifeline, as the
 *    engine's is (packaging/engine/boot.ts): when it closes, the relay stops.
 *
 * Environment: `REMOTE_URL`, `REMOTE_PIN` (64 hex), `REMOTE_SESSION_FILE`, and for the relay `LOCAL_TOKEN` and
 * `CORS_ORIGINS` (the webview's origin), set by the app. It imports nothing but Node and this tree, so the app runs it
 * directly. Output is codes only: no addresses, paths, cookies or passwords.
 */
import { normalizePin } from '../../../packages/cli/src/worker/pin.ts';
import { parseServerAddress } from './address.ts';
import { probeServer, signInToServer, signOutOfServer } from './client.ts';
import { createRelay } from './relay.ts';
import { deleteSession, readSession, writeSession } from './session-file.ts';

const MAX_PASSWORD_BYTES = 1024;

const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

function readStdin(limit: number): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    process.stdin.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        resolve(null);
        process.stdin.destroy();
      } else chunks.push(chunk);
    });
    process.stdin.once('end', () => {
      resolve(
        Buffer.concat(chunks)
          .toString('utf8')
          .replace(/\r?\n$/, ''),
      );
    });
    process.stdin.once('error', () => {
      resolve(null);
    });
  });
}

const role = process.argv[2] ?? 'relay';
const address = parseServerAddress(process.env['REMOTE_URL'] ?? '');
const pin = normalizePin(process.env['REMOTE_PIN'] ?? '');
const sessionFile = process.env['REMOTE_SESSION_FILE'] ?? '';

if (!address.ok) {
  say(`remote-${role} error=${address.code}`);
  process.exit(2);
}
const serverUrl = address.url;

if (role === 'probe') {
  const result = await probeServer(serverUrl);
  say(result.ok ? `remote-probe fingerprint=${result.fingerprint}` : `remote-probe error=${result.code}`);
  process.exit(result.ok ? 0 : 1);
}

if (pin === null || sessionFile === '') {
  say(`remote-${role} error=invalid-pin`);
  process.exit(2);
}

if (role === 'sign-in') {
  const password = await readStdin(MAX_PASSWORD_BYTES);
  const result =
    password === null
      ? { ok: false as const, code: 'wrong-password' as const }
      : await signInToServer(serverUrl, pin, password);
  if (result.ok) {
    writeSession(sessionFile, result.session);
    say('remote-sign-in ok');
    process.exit(0);
  }
  say(`remote-sign-in error=${result.code}`);
  process.exit(1);
}

if (role === 'sign-out') {
  const session = readSession(sessionFile);
  if (session !== null) await signOutOfServer(serverUrl, pin, session);
  deleteSession(sessionFile);
  say('remote-sign-out done');
  process.exit(0);
}

if (role !== 'relay') {
  say('remote-role error=unknown');
  process.exit(2);
}

const token = process.env['LOCAL_TOKEN'] ?? '';
if (!/^[0-9a-f]{64}$/.test(token)) {
  say('remote-relay error=no-token');
  process.exit(2);
}
const origins = (process.env['CORS_ORIGINS'] ?? '')
  .split(',')
  .map((origin) => origin.trim())
  .filter((origin) => origin !== '');

const relay = createRelay({
  serverUrl,
  pin,
  token,
  webviewOrigins: origins,
  session: () => readSession(sessionFile),
  forgetSession: () => {
    deleteSession(sessionFile);
  },
  onState: (state) => {
    say(`relay-state ${state}`);
  },
});

const stop = (): void => {
  relay.close().then(
    () => process.exit(0),
    () => process.exit(0),
  );
  setTimeout(() => process.exit(0), 2000).unref();
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
if (process.env['ENGINE_PARENT_PIPE'] === '1') {
  process.stdin.once('end', stop);
  process.stdin.once('error', stop);
  process.stdin.resume();
}

const port = await relay.listen(0);
say(`engine-ready port=${String(port)}`);
void relay.check();
