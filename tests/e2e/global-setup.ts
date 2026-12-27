/**
 * Runs after the webServer is up and before any test: proves the server at baseURL serves THIS lane's
 * build. A freshly started preview always does; a reused one (PW_REUSE_SERVER=1) might belong to another
 * worktree or be an older build of this one, which would make every result meaningless. The entry HTML
 * names content-hashed assets, so byte-equal HTML means the same build.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { resolveE2eServer } from './server.ts';

export default async function globalSetup(): Promise<void> {
  const server = resolveE2eServer();
  const builtFile = path.join(server.repoRoot, server.outDir, 'index.html');
  const built = await readFile(builtFile, 'utf8').catch(() => null);
  const response = await fetch(new URL('/', server.baseURL));
  const served = await response.text();
  if (built !== null && response.ok && served === built) return;

  const remedy = server.reuseExistingServer
    ? 'Stop that server or unset PW_REUSE_SERVER so the run builds and serves its own.'
    : 'Is another process holding the port? Set E2E_PORT or stop it.';
  throw new Error(
    built === null
      ? `e2e: ${builtFile} does not exist, so the server at ${server.baseURL} cannot be verified. ${remedy}`
      : `e2e: the server at ${server.baseURL} (HTTP ${String(response.status)}) does not serve the build in ` +
          `${server.outDir} (lane '${server.lane}', ${server.repoRoot}). ${remedy}`,
  );
}
