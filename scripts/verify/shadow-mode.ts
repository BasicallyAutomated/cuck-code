/**
 * verify-shadow-mode (A5.11): an automation in shadow writes nothing (the effect port is a spy that must stay at 0
 * calls), its report lists would-have against what people did, and only a person promotes it. The mutants break one
 * rule each and must be caught.
 *
 *   node scripts/verify/shadow-mode.ts        (no database, no network)
 */
import {
  ShadowRefused,
  createAutomation,
  handleEvent,
  memoryShadowStore,
  promote,
  recordActual,
  report as shadowReport,
  type Effect,
  type ShadowDeps,
} from '../../server/features/shadow/shadow.ts';

let failed = 0;
const check = (name: string, ok: boolean, note = ''): void => {
  if (!ok) failed += 1;
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name}${note === '' ? '' : `  (${note})`}\n`);
};
const notify: Effect = { kind: 'notify', target: 'on-call' };
const task: Effect = { kind: 'task', target: 'rotate-key' };

function world(decide?: ShadowDeps['decide']): { deps: ShadowDeps; writes: () => number } {
  let writes = 0;
  return {
    writes: () => writes,
    deps: {
      store: memoryShadowStore(),
      effects: { apply: () => ((writes += 1), Promise.resolve()) },
      now: () => 1,
      ...(decide === undefined ? {} : { decide }),
    },
  };
}

async function shadowRun(decide?: ShadowDeps['decide']): Promise<number> {
  const { deps, writes } = world(decide);
  await createAutomation(deps, 'a', 'p');
  for (const key of ['e1', 'e2', 'e3']) await handleEvent(deps, 'a', key, () => [notify, task]);
  return writes();
}
check('an automation in shadow writes nothing (write spy 0)', (await shadowRun()) === 0);
const acting = await shadowRun({ acts: () => true });
check('mutant: acting in shadow is caught', acting !== 0, `${String(acting)} writes`);

{
  const { deps } = world();
  await createAutomation(deps, 'a', 'p');
  await handleEvent(deps, 'a', 'e1', () => [notify]);
  await recordActual(deps, 'a', 'e1', [notify]);
  await handleEvent(deps, 'a', 'e2', () => [notify]);
  await recordActual(deps, 'a', 'e2', [task]);
  await handleEvent(deps, 'a', 'e3', () => [notify]);
  await recordActual(deps, 'a', 'e4', [task]);
  const r = await shadowReport(deps, 'a');
  const byKey = Object.fromEntries(r.rows.map((row) => [row.eventKey, row.verdict]));
  check(
    'the report lists would-have against actual per event',
    byKey['e1'] === 'same' &&
      byKey['e2'] === 'differs' &&
      byKey['e3'] === 'would-only' &&
      byKey['e4'] === 'actual-only' &&
      r.agreement === 0.25,
    JSON.stringify(byKey),
  );
}

async function promoted(
  kind: 'person' | 'session' | 'automation' | 'system',
  decide?: ShadowDeps['decide'],
): Promise<boolean> {
  const { deps } = world(decide);
  await createAutomation(deps, 'a', 'p');
  await handleEvent(deps, 'a', 'e1', () => [notify]);
  try {
    await promote(deps, 'a', { kind, id: 'x' });
    return true;
  } catch (error) {
    if (error instanceof ShadowRefused) return false;
    throw error;
  }
}
check('a person promotes it', await promoted('person'));
check(
  'a session, an automation and the system cannot',
  !(await promoted('session')) && !(await promoted('automation')) && !(await promoted('system')),
);
check('mutant: promotion by anyone is caught', await promoted('session', { mayPromote: () => true }));
{
  const { deps, writes } = world();
  await createAutomation(deps, 'a', 'p');
  await handleEvent(deps, 'a', 'e1', () => [notify]);
  await promote(deps, 'a', { kind: 'person', id: 'person-1' });
  await handleEvent(deps, 'a', 'e2', () => [notify]);
  check('after promotion it acts', writes() === 1);
}

process.stdout.write(
  failed === 0 ? '\nverify-shadow-mode: all checks passed\n' : `\nverify-shadow-mode: ${String(failed)} failed\n`,
);
process.exit(failed === 0 ? 0 : 1);
