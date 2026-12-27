/**
 * The fleet rules rollout from the command line (ledger A3.30). One command each:
 *   node server/features/fleet/rules-version-cli.ts status   --state <file>
 *   node server/features/fleet/rules-version-cli.ts rollout <version> --state <file> [--by <who>] [--force]
 *   node server/features/fleet/rules-version-cli.ts rollback --state <file> [--by <who>]
 * `--state` (or FLEET_RULES_STATE) is the server's rollout file; a running server picks the change up at its next
 * admission (./rules-version-store.ts). Jobs already waiting keep the version they were admitted under.
 */
import { parseArgs } from 'node:util';
import { FLEET_RULES } from './rules-version.ts';
import { RolloutRefused, RulesRollout } from './rules-version-rollout.ts';
import { fileRolloutStore } from './rules-version-store.ts';

export async function main(argv: readonly string[], out: (line: string) => void = console.log): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { state: { type: 'string' }, by: { type: 'string' }, force: { type: 'boolean' } },
  });
  const file = values.state ?? process.env['FLEET_RULES_STATE'];
  const [command, version] = positionals;
  if (file === undefined || command === undefined) {
    out('usage: rules-version-cli.ts status|rollout <version>|rollback --state <file> [--by <who>] [--force]');
    return 2;
  }
  const rollout = new RulesRollout({ store: fileRolloutStore(file), now: () => new Date() });
  await rollout.load();
  const by = values.by ?? 'cli';
  try {
    if (command === 'rollout') {
      const to = Number(version);
      if (!Number.isInteger(to)) throw new RolloutRefused('rollout needs a version number.');
      await rollout.rollOut(to, by, { force: values.force === true });
    } else if (command === 'rollback') {
      await rollout.rollBack(by);
    } else if (command !== 'status') {
      out(`unknown command ${command}`);
      return 2;
    }
  } catch (error) {
    if (!(error instanceof RolloutRefused)) throw error;
    out(`refused: ${error.message}`);
    return 1;
  }
  const state = rollout.state();
  const active = rollout.active();
  out(
    `active: v${String(active.version)} (${active.name}); previous: ${state.previous === null ? 'none' : `v${String(state.previous)}`}`,
  );
  for (const rules of FLEET_RULES) out(`  v${String(rules.version)} ${rules.name}: ${rules.summary}`);
  for (const change of state.history.slice(-5))
    out(`  ${change.at} ${change.kind} v${String(change.from)} → v${String(change.to)} by ${change.by}`);
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
