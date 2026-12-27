/**
 * The packages the portability check mounts by default. A package joins when it is meant to mount in another
 * host; `mount` names a module of its own whose default export renders a representative tree into the host's root
 * (without one, the check imports the package and lists its exports).
 *
 * The kits (`@cuckcode/ui`, `@cuckcode/chat-ui`) joined when A1.11 took them off the app's own code (`src/copy`,
 * `src/lib`, `brand/`, the router, generated modules). What remains is type-only imports of `src/api/contract`, which
 * the build erases, so the check sees no app module in either bundle.
 */
import path from 'node:path';
import { REPO_ROOT } from '../lib/paths.ts';

export interface PortablePackage {
  readonly name: string;
  /** The package's folder (absolute). */
  readonly dir: string;
  /** The entry it is mounted from (its `exports['.']`, or a subpath's), relative to `dir`. */
  readonly entry: string;
  /** A module (absolute path) whose default export mounts the package into the host's root. */
  readonly mount?: string;
}

const pkg = (name: string, folder: string, mount?: string, entry = './src/index.ts'): PortablePackage => ({
  name,
  dir: path.join(REPO_ROOT, folder),
  entry,
  ...(mount === undefined ? {} : { mount: path.join(import.meta.dirname, mount) }),
});

export const PORTABLE_PACKAGES: readonly PortablePackage[] = [
  pkg('@cuckcode/ui', 'packages/ui', 'bare-host/mount-ui.ts'),
  // The Front Pages entry (C2c.1): its own build, so a host importing only `./apps` is checked on what it reaches.
  pkg('@cuckcode/ui/apps', 'packages/ui', 'bare-host/mount-apps.ts', './src/apps.ts'),
  pkg('@cuckcode/chat-ui', 'packages/chat-ui'),
  pkg('@cuckcode/memory', 'packages/memory'),
  pkg('@cuckcode/model-routing', 'packages/model-routing'),
  pkg('@cuckcode/agent-runtime', 'packages/agent-runtime'),
];
