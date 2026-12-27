/**
 * A source MUTANT for verify-local-machines (L.8), loaded into the local engine's process with `--import`: it rewrites
 * ../rules.ts as Node loads it so local mode IGNORES the machine's ceiling (every machine answers Full). The suite must
 * fail against it (a lease above the ceiling goes through), or the suite proves nothing. The file on disk is never
 * touched, so mutant runs can sit beside other runs in one tree.
 */
import { registerHooks } from 'node:module';

export const CEILING_LINE =
  "return off ? { level: 'none', reason: 'off' } : { level: machine.ceiling, reason: 'owner' };";
const MUTATED = "return off ? { level: 'none', reason: 'off' } : { level: 'full', reason: 'owner' };";

registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!url.endsWith('/server/features/machines/rules.ts')) return loaded;
    const raw = loaded.source;
    const source =
      typeof raw === 'string'
        ? raw
        : raw === undefined
          ? ''
          : new TextDecoder().decode(raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw);
    if (!source.includes(CEILING_LINE))
      throw new Error('ceiling-ignored: the mutated line is not in rules.ts any more');
    return { ...loaded, source: source.replace(CEILING_LINE, MUTATED) };
  },
});
