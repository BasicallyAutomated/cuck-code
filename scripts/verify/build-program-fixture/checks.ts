/**
 * What the Build Program proof reads back after each scenario: the sample repo's integration branch, its ledger, the
 * program's state, the lanes' branches and the dispatcher's timeline. Every check states its evidence.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { idleWhileFitWaits } from '../../../server/features/workflows/templates/build-program/dispatch.ts';
import { BUILD_PROGRAM_DISPATCH } from '../../../server/features/workflows/templates/build-program/dispatch.ts';
import type { ProgramState } from '../../../server/features/workflows/templates/build-program/bp/git.ts';
import { INTEGRATION, MACHINES, type Scenario } from './scenario.ts';

export interface Check {
  readonly name: string;
  readonly ok: boolean;
  readonly evidence: string;
}

const LANES = { s1: 'S.1', s2: 'S.2', s3: 'S.3' } as const;
type Lane = keyof typeof LANES;

const state = (s: Scenario): ProgramState =>
  JSON.parse(readFileSync(path.join(s.root, '.git', 'build-program', 'state.json'), 'utf8')) as ProgramState;
const merges = (s: Scenario, lane: string): readonly string[] =>
  s.git('log', '--merges', '--format=%H', `--grep=^merge: lane ${lane} `, INTEGRATION).split('\n').filter(Boolean);
const ledger = (s: Scenario): string => s.git('show', `${INTEGRATION}:LEDGER.md`);
const tickOf = (text: string, line: string): string | null =>
  text.split('\n').find((row) => row.startsWith(`- [x] **${line}**`)) ?? null;
const check = (name: string, ok: boolean, evidence: string): Check => ({ name: name, ok, evidence });

function mergedOnceAndTicked(s: Scenario, lanes: readonly Lane[]): Check[] {
  const text = ledger(s);
  const each = lanes.map((lane) => {
    const found = merges(s, lane);
    const tick = tickOf(text, LANES[lane]);
    return {
      lane,
      count: found.length,
      ticked: tick !== null && found[0] !== undefined && tick.includes(`merge ${found[0].slice(0, 10)}`),
    };
  });
  return [
    check(
      `[${s.name}] ${lanes.join(', ')} each merged exactly once`,
      each.every((e) => e.count === 1),
      each.map((e) => `${e.lane}: ${String(e.count)} merge commit(s)`).join(', '),
    ),
    check(
      `[${s.name}] each line ticked naming its merge commit`,
      each.every((e) => e.ticked),
      each.map((e) => `${LANES[e.lane]} ${e.ticked ? 'ticked' : 'NOT ticked'}`).join(', '),
    ),
  ];
}

function idle(s: Scenario): Check {
  const events = s.timeline();
  const runs = [...new Set(events.map((event) => event.run))];
  const found = runs.flatMap((run) =>
    idleWhileFitWaits(
      events.filter((event) => event.run === run),
      MACHINES,
      BUILD_PROGRAM_DISPATCH,
      500,
    ),
  );
  return check(
    `[${s.name}] no machine idle while fit work waited`,
    found.length === 0,
    found.length === 0
      ? `${String(events.length)} events over ${String(runs.length)} run(s), 0 idle stretches`
      : found
          .slice(0, 3)
          .map((v) => `${v.machine} idle ${String(v.ms)} ms (${v.key})`)
          .join('; '),
  );
}

const done = (s: Scenario): Check => {
  const lease = s.lease();
  return check(
    `[${s.name}] the program finished`,
    lease?.status === 'done',
    `status ${String(lease?.status)} after ${String(lease?.runs)} run(s)${lease?.error === null || lease?.error === undefined ? '' : `, ${lease.error.slice(0, 200)}`}`,
  );
};

export function checkHappy(s: Scenario): readonly Check[] {
  const st = state(s);
  const lease = s.lease();
  const result = (lease?.result ?? {}) as { ticked?: string[]; intake?: number };
  const shardRuns = s.timeline().filter((event) => event.type === 'started' && event.key.includes('shards#'));
  const fix = s.git('log', '--format=%s', 'lane/s2');
  const s2Merge = merges(s, 's2')[0] ?? '';
  const fixInMerge =
    s2Merge !== '' && s.git('log', '--format=%s', `${s2Merge}^2`).split('\n').includes('lane(s2): fix budgets');
  const dbs = (['s1', 's2', 's3'] as const).map((lane) =>
    // The lane agent's own last commit (a pre-flight's merge of the integration head carries no trailer).
    s.git('log', '-1', '--no-merges', '--format=%(trailers:key=Lane-Database,valueonly)', `lane/${lane}`).trim(),
  );
  const affinity = JSON.parse(readFileSync(path.join(s.dir, 'affinity.json'), 'utf8')) as Record<string, string>;
  const machinesUsed = new Set(
    s
      .timeline()
      .filter((e) => e.type === 'started')
      .map((e) => ('machine' in e ? e.machine : '')),
  );
  const catalogs = ['en', 'es', 'pt'].map(
    (locale) => JSON.parse(s.git('show', `${INTEGRATION}:i18n/${locale}.json`)) as Record<string, string>,
  );
  const fragmentsLeft = s.git('ls-tree', '-r', '--name-only', INTEGRATION, 'i18n/fragments');
  return [
    done(s),
    ...mergedOnceAndTicked(s, ['s1', 's2', 's3']),
    check(
      `[${s.name}] the wave gate ran split into shards across machines, all green`,
      lease?.status === 'done' && shardRuns.length === 3,
      `${String(shardRuns.length)} shards on ${[...new Set(shardRuns.map((e) => ('machine' in e ? e.machine : '')))].join(' + ')}; closed: ${JSON.stringify(result.ticked)}`,
    ),
    check(
      `[${s.name}] the size-budget break was fixed in s2’s pre-flight, before its merge`,
      fix.includes('lane(s2): fix budgets') && fixInMerge,
      `lane/s2: ${fix.split('\n').join(' | ')}; the fix is inside the s2 merge: ${String(fixInMerge)}`,
    ),
    check(
      `[${s.name}] the merge queue never saw a red (every merge check green)`,
      st.mergeChecks.length > 0 && st.mergeChecks.every((m) => m.green),
      st.mergeChecks
        .map((m) => `[${m.lanes.join(',')}] ${m.green ? 'green' : `RED ${m.reds.join(',')}`} (${m.selected.join(',')})`)
        .join('; '),
    ),
    check(
      `[${s.name}] each lane on its own database`,
      new Set(dbs).size === 3 && dbs.every((db, i) => db.endsWith(`s${String(i + 1)}.db`)),
      dbs.map((db) => db.split('/').slice(-3).join('/')).join(', '),
    ),
    check(
      `[${s.name}] lanes spread over both machines`,
      machinesUsed.size === 2 && affinity['s1'] !== affinity['s2'],
      `lanes: ${JSON.stringify(affinity)}; jobs ran on ${[...machinesUsed].join(', ')}`,
    ),
    check(
      `[${s.name}] the lanes’ string fragments folded by the integrator`,
      catalogs.every((c) => typeof c['greet.hello'] === 'string') && fragmentsLeft === '',
      `greet.hello = ${catalogs.map((c) => String(c['greet.hello'])).join(' / ')}; fragments left: ${fragmentsLeft === '' ? 'none' : fragmentsLeft}`,
    ),
    check(
      `[${s.name}] intake filed under ## Intake`,
      ledger(s).includes('farewell wants a locale-aware date') && (result.intake ?? 0) === 1,
      `intake added: ${String(result.intake)}`,
    ),
    idle(s),
  ];
}

export function checkKill(s: Scenario): readonly Check[] {
  const lease = s.lease();
  return [
    done(s),
    check(
      `[${s.name}] the heartbeat resumed the SIGKILLed orchestrator`,
      (lease?.runs ?? 0) >= 2 && s.heartbeats.some((line) => line.includes('(dead')),
      `${String(lease?.runs)} runs; ${s.heartbeats.join(' / ')}`,
    ),
    ...mergedOnceAndTicked(s, ['s1', 's2', 's3']),
    idle(s),
  ];
}

export function checkOutage(s: Scenario): readonly Check[] {
  const lease = s.lease();
  return [
    done(s),
    check(
      `[${s.name}] the outage stopped the run and the heartbeat resumed it after`,
      (lease?.runs ?? 0) >= 2 &&
        s.heartbeats.some((line) => line.includes('(transient')) &&
        s.heartbeats.some((line) => line.startsWith('stopped:') && line.includes('outage')),
      s.heartbeats.join(' / '),
    ),
    ...mergedOnceAndTicked(s, ['s1', 's2', 's3']),
    idle(s),
  ];
}

export function checkStalled(s: Scenario): readonly Check[] {
  const lease = s.lease();
  const ticked = ['S.1', 'S.2', 'S.3'].filter((line) => tickOf(ledger(s), line) !== null);
  return [
    check(
      `[${s.name}] CONTROL heartbeat off: the outage stalls the program`,
      lease?.status === 'failed' && (lease.error ?? '').includes('outage') && lease.runs === 1 && ticked.length === 0,
      `status ${String(lease?.status)}, ${String(lease?.runs)} run(s), ticked: ${ticked.length === 0 ? 'none' : ticked.join(', ')}`,
    ),
  ];
}

export function checkPreflightOff(s: Scenario): readonly Check[] {
  const st = state(s);
  const red = st.mergeChecks.find((m) => !m.green);
  const sent = st.sentBack.find((item) => item.lane === 's2');
  const text = ledger(s);
  const fix = s.git('log', '--format=%s', 'lane/s2');
  return [
    done(s),
    check(
      `[${s.name}] CONTROL pre-flight off: the budget break reaches the merge`,
      red !== undefined &&
        red.reds.includes('budgets') &&
        (sent?.revert ?? null) !== null &&
        !fix.includes('fix budgets'),
      `merge check ${red === undefined ? 'never red' : `RED ${red.reds.join(',')} over [${red.lanes.join(',')}]`}; s2 ${sent === undefined ? 'not sent back' : `sent back (${sent.why}), reverted ${String(sent.revert).slice(0, 10)}`}`,
    ),
    check(
      `[${s.name}] CONTROL: only the traced lane was sent back; S.2 stays open`,
      tickOf(text, 'S.2') === null &&
        tickOf(text, 'S.1') !== null &&
        tickOf(text, 'S.3') !== null &&
        st.sentBack.length === 1,
      `sent back: ${st.sentBack.map((item) => item.lane).join(', ')}; S.2 ${tickOf(text, 'S.2') === null ? 'open' : 'ticked'}`,
    ),
    existsSync(path.join(s.root, '.git')) ? idle(s) : check('idle', false, 'no repo'),
  ];
}
