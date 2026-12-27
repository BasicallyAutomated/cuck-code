/**
 * A source MUTANT for verify-local-runs (L.8), loaded into the local engine's process with `--import`: it rewrites
 * ../own-guard.ts as Node loads it so the engine SKIPS the check of this app's own ports and storage (a `lan` run may
 * take the engine's port or name its database). The suite must fail against it (the run it must refuse is accepted),
 * or the suite proves nothing. The file on disk is never touched.
 */
import { registerHooks } from 'node:module';

export const GUARD_LINE = 'const machines = machinesOf(app);';
const MUTATED = 'return null;';

registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!url.endsWith('/server/features/runs/own-guard.ts')) return loaded;
    const raw = loaded.source;
    const source =
      typeof raw === 'string'
        ? raw
        : raw === undefined
          ? ''
          : new TextDecoder().decode(raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw);
    if (!source.includes(GUARD_LINE))
      throw new Error('lan-block-skipped: the guarded line is not in own-guard.ts any more');
    return { ...loaded, source: source.replace(GUARD_LINE, MUTATED) };
  },
});
