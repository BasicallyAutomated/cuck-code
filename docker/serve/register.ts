/**
 * Preloaded with `node --import`: resolves the workspace packages to `packages/<name>/` inside the engine tree, as
 * the desktop app's packaging/engine/boot.ts does (the CLI loads the server tree directly, without that entry).
 */
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { workspaceTarget, type WorkspaceMap } from '/app/engine/resolve.ts';

const root = new URL('file:///app/engine/');
const map = JSON.parse(readFileSync(new URL('workspace-packages.json', root), 'utf8')) as WorkspaceMap;

registerHooks({
  resolve(specifier, context, nextResolve) {
    const target = workspaceTarget(specifier, map);
    return target === null ? nextResolve(specifier, context) : { url: new URL(target, root).href, shortCircuit: true };
  },
});
