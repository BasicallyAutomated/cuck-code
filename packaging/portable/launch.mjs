/**
 * What the download's `bin/<command>` runs on the Node beside it (docs/architecture/portable-download.md). The
 * layout it finds around itself: `engine/` (the server tree, as the desktop app carries it), `web/` (the page) and
 * `cli/cli.js` (the command). It names the first two to the command, resolves the workspace packages inside the
 * engine tree as packaging/engine/boot.ts does, and starts the command.
 */
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { workspaceTarget } from './engine/resolve.ts';

const root = new URL('./engine/', import.meta.url);
const map = JSON.parse(readFileSync(new URL('workspace-packages.json', root), 'utf8'));
registerHooks({
  resolve(specifier, context, nextResolve) {
    const target = workspaceTarget(specifier, map);
    return target === null ? nextResolve(specifier, context) : { url: new URL(target, root).href, shortCircuit: true };
  },
});

const cli = fileURLToPath(new URL('./cli/cli.js', import.meta.url));
const { prefix } = JSON.parse(readFileSync(new URL('./install.json', import.meta.url), 'utf8'));
process.env[`${prefix}_ENGINE_ROOT`] ||= fileURLToPath(new URL('./server', root));
process.env[`${prefix}_WEB_ROOT`] ||= fileURLToPath(new URL('./web', import.meta.url));
// The app opens this same command in its own terminals: it finds it by the script this process runs.
process.argv[1] = cli;
await import(new URL('./cli/cli.js', import.meta.url).href);
