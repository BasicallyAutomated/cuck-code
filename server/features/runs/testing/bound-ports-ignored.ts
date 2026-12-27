/**
 * A source MUTANT for verify-local-own-ports (L.8), loaded into the local engine's process with `--import`: it
 * rewrites ../own-guard.ts as Node loads it so the guard reads only the configuration, never the ports the app has
 * actually bound (a configured 0 is then never checked). The proof must fail against it, or it proves nothing. The
 * file on disk is never touched, so mutant runs can sit beside other runs in one tree.
 */
import { registerHooks } from 'node:module';

export const BOUND_LINE = '    ...boundPortsOf(app),\n';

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
    if (!source.includes(BOUND_LINE))
      throw new Error('bound-ports-ignored: the mutated line is not in own-guard.ts any more');
    return { ...loaded, source: source.replace(BOUND_LINE, '') };
  },
});
