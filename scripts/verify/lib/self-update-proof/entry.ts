/**
 * The self-update proof app's entry (./Dockerfile): the real app as its D.7 proof child starts it
 * (server/features/deploys/testing/local-self-child.ts `--real`: server/main.ts's setup, its own sessions, the
 * runtime's drain at SIGTERM and its resume through the deploy gate), with what makes one proof version unlike the
 * last, read from the version's own files:
 *
 *   ./flavor        ok (default) | unready (a migration this version never applies: /readyz says "pending", the page
 *                   renders) | wrongbuild (reports another build id) | slow (starts 45 s late) | fades (answers, then
 *                   switches its LAN page off 45 s after it starts: unhealthy inside the confirm window)
 *   CCSU_PROOF_FLAGS   the child's proof seams for one run (a mutant: --mutant=<name>, --policy-decides, …), from the
 *                   proof site's .env; empty: none
 *
 * Only ever in a proof site (the verify refuses a real site's names): a real image runs docker/serve/entrypoint.sh.
 */
import { readFileSync } from 'node:fs';

const flavor = (() => {
  try {
    return readFileSync(new URL('./flavor', import.meta.url), 'utf8').trim();
  } catch {
    return 'ok';
  }
})();
const flags = (process.env['CCSU_PROOF_FLAGS'] ?? '').split(/\s+/).filter((flag) => flag !== '');
process.stdout.write(`proof-flavor ${flavor} flags=[${flags.join(' ')}]\n`);
if (flavor === 'unready') process.env['MIGRATE_ON_START'] = 'false';
if (flavor === 'wrongbuild') process.env['CUCK_BUILD_ID'] = 'cc-000000000000';
if (flavor === 'slow') await new Promise((resolve) => setTimeout(resolve, 45_000));
process.argv.push('--real', ...flags);
// A URL, not a literal: the scripts' type-check (tsconfig.node.json) would otherwise take in the whole engine, which
// has its own (server/tsconfig.json).
await import(new URL('../../../../server/features/deploys/testing/local-self-child.ts', import.meta.url).href);
if (flavor === 'fades') {
  setTimeout(() => {
    void fetch(`http://127.0.0.1:${process.env['PORT'] ?? ''}/v1/lan`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${process.env['LOCAL_TOKEN'] ?? ''}`, 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    }).then((r) => process.stdout.write(`proof-flavor fades: LAN page off (${String(r.status)})\n`));
  }, 45_000).unref();
}
