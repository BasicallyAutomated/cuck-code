/**
 * A source MUTANT for verify-local-code-sandbox (L.8), loaded into the local engine's process with `--import`: it
 * rewrites ../local-code.ts as Node loads it so a local code command never gets the sandbox (it runs directly whatever
 * this machine's setting says). The proof must fail against it, or it proves nothing. The file on disk is never
 * touched, so mutant runs can sit beside other runs in one tree.
 */
import { registerHooks } from 'node:module';

export const SANDBOX_LINE = "  if (choice.kind === 'sandboxed') {";
const MUTATED = "  if (choice.kind === 'sandboxed' && choice.tool === '\\0') {";

registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!url.endsWith('/server/features/sandboxes/local-code.ts')) return loaded;
    const raw = loaded.source;
    const source =
      typeof raw === 'string'
        ? raw
        : raw === undefined
          ? ''
          : new TextDecoder().decode(raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw);
    if (!source.includes(SANDBOX_LINE))
      throw new Error('code-sandbox-skipped: the mutated line is not in local-code.ts any more');
    return { ...loaded, source: source.replace(SANDBOX_LINE, MUTATED) };
  },
});
