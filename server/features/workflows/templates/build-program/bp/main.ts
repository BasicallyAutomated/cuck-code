/**
 * The Build Program's step tool: `node .build-program/bp/main.ts <step> [args]`, one call per workflow step, run on
 * whichever machine the placement policy chose. It prints one JSON line last (what the workflow reads) and exits 0,
 * or prints why on stderr and exits 1. Every step reads the repository before it changes it, so the workflow can run
 * any step again after a crash or an outage and nothing happens twice.
 *
 *   plan                      the integration branch made from the base when missing; the wave's counts
 *   sweep [<carried lane>…]   the lanes of this round (lines whose dependencies are merged), recorded in the state;
 *                             lanes still at work from an earlier round are named, carried in flight, never re-swept
 *   open|work|check|fix <lane> <lines>   a lane's tree, its agent's work, its pre-flight check, its agent's fix
 *   merge <lane>…             the batch merge with one targeted merge check
 *   gate-plan | shard <id>    the wave gate's shards, and one shard on the integration head
 *   close <shard>…            ticks, intake, and the base moved only if the config says so
 *   next-base                 the next wave's integration branch, cut once its dependencies here are merged
 *   measure | propose <change>   the job history split into running and queued; a process change on that evidence
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readConfig } from './config.ts';
import { close, gatePlan, runShard } from './gate.ts';
import { branchExists, git, readState, rootOf, stateDir, updateState } from './git.ts';
import { checkLane, fixLane, openLane, workLane } from './lanes.ts';
import { parseLedger, sweepLines } from './ledger.ts';
import { mergeBatch } from './merge.ts';
import { measure, nextBase, propose } from './process.ts';

const lines = (value: string | undefined): readonly string[] => (value ?? '').split(',').filter((item) => item !== '');

function plan(root: string) {
  const config = readConfig(root);
  if (!branchExists(root, config.integration)) git(root, ['branch', config.integration, config.base]);
  if (git(root, ['rev-parse', '--abbrev-ref', 'HEAD']) !== config.integration)
    git(root, ['checkout', '-q', config.integration]);
  const exclude = path.join(path.dirname(stateDir(root)), 'info', 'exclude');
  mkdirSync(path.dirname(exclude), { recursive: true });
  if (!existsSync(exclude) || !readFileSync(exclude, 'utf8').includes('.lane/')) appendFileSync(exclude, '\n.lane/\n');
  mkdirSync(path.join(root, '.lane'), { recursive: true });
  const ledger = parseLedger(readFileSync(path.join(root, config.ledger), 'utf8'));
  const wave = ledger.filter((line) => line.wave === config.wave);
  if (!existsSync(path.join(root, config.plan))) throw new Error(`the plan ${config.plan} is missing`);
  return {
    wave: config.wave,
    integration: config.integration,
    preflight: config.preflight,
    softBarrier: config.softBarrier,
    nextWave: config.nextWave?.wave ?? null,
    testPolicy: config.testPolicy,
    lines: wave.length,
    open: wave.filter((line) => !line.done).length,
  };
}

function sweep(root: string, carried: readonly string[]) {
  const config = readConfig(root);
  const state = readState(root);
  const ledger = parseLedger(readFileSync(path.join(root, config.ledger), 'utf8'));
  const merged = new Set(state.merged.flatMap((record) => record.lines));
  const blocked = new Set(state.sentBack.flatMap((item) => state.lanes[item.lane] ?? []));
  // Lanes the workflow still has at work (the soft round barrier passed them): their lines are in flight.
  const inFlight = carried.filter((lane) => !state.merged.some((record) => record.lane === lane));
  const flying = new Set(inFlight.flatMap((lane) => state.lanes[lane] ?? []));
  const round = sweepLines(ledger, config.wave, merged, blocked, config.linesPerLane, flying);
  updateState(root, (now) => {
    const lanes = { ...now.lanes };
    for (const lane of round.lanes) lanes[lane.id] = lane.lines;
    return { lanes, sweeps: [...now.sweeps, { at: Date.now(), lanes: round.lanes.map((lane) => lane.id), inFlight }] };
  });
  return { ...round, inFlight, blocked: [...blocked] };
}

function main(argv: readonly string[]): unknown {
  const [step, ...rest] = argv;
  const root = rootOf(process.cwd());
  const config = () => readConfig(root);
  const linesOf = (lane: string): readonly string[] => readState(root).lanes[lane] ?? [lane.toUpperCase()];
  switch (step) {
    case 'plan':
      return plan(root);
    case 'sweep':
      return sweep(root, rest);
    case 'open':
      return openLane(root, config(), rest[0] ?? '', lines(rest[1]));
    case 'work':
      return workLane(root, config(), rest[0] ?? '', lines(rest[1]));
    case 'check':
      return checkLane(root, config(), rest[0] ?? '', lines(rest[1]));
    case 'fix':
      return fixLane(root, config(), rest[0] ?? '', lines(rest[1]));
    case 'merge':
      return mergeBatch(root, config(), rest, linesOf);
    case 'gate-plan':
      return gatePlan(root, config());
    case 'shard':
      return runShard(root, config(), rest[0] ?? '');
    case 'close': {
      const closed = close(root, config(), rest);
      // A next wave not cut early (or planned late) is cut now, at the latest.
      const next = nextBase(root, config(), true);
      return { ...closed, nextBase: next };
    }
    case 'next-base':
      return nextBase(root, config(), false);
    case 'measure':
      return measure(root);
    case 'propose':
      return propose(root, config(), rest.join(' '));
    default:
      throw new Error(`no such step: ${String(step)}`);
  }
}

try {
  process.stdout.write(`\n${JSON.stringify(main(process.argv.slice(2)))}\n`);
} catch (error) {
  process.stderr.write(`build-program: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
