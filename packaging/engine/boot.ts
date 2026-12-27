/**
 * The desktop app's engine entry point (src-tauri/src/engine.rs runs `<binary>-node <resources>/engine/boot.ts`):
 * resolves the workspace packages to `packages/<name>/` inside this tree (./resolve.ts says why), then starts the
 * engine (`node server/main.ts`). Everything else (the port, the launch token, the database) arrives in the
 * environment the launcher sets.
 */
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { workspaceTarget, type WorkspaceMap } from './resolve.ts';

const root = new URL('./', import.meta.url);
const map = JSON.parse(readFileSync(new URL('workspace-packages.json', root), 'utf8')) as WorkspaceMap;

registerHooks({
  resolve(specifier, context, nextResolve) {
    const target = workspaceTarget(specifier, map);
    return target === null ? nextResolve(specifier, context) : { url: new URL(target, root).href, shortCircuit: true };
  },
});

// The app holds the other end of stdin (src-tauri/src/engine.rs `ENGINE_PARENT_PIPE`). When it closes, the app is
// gone (quit, crashed or killed): shut down as on SIGTERM (a clean stop checkpoints SQLite), and exit regardless
// after a grace period, so an engine never outlives its app.
const SHUTDOWN_GRACE_MS = 5000;
if (process.env['ENGINE_PARENT_PIPE'] === '1') {
  const lost = (): void => {
    setTimeout(() => process.exit(0), SHUTDOWN_GRACE_MS).unref();
    process.emit('SIGTERM', 'SIGTERM');
  };
  process.stdin.once('end', lost);
  process.stdin.once('error', lost);
  process.stdin.resume();
}

await import(new URL('server/main.ts', root).href);
