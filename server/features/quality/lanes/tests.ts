/**
 * Lane TESTS's wiring (round two, A5.45; docs/architecture/test-protection.md): test protection with the person's
 * `propose_test_change` cards, reproduction-first, and the phase each mode is in told at the start of every turn.
 *
 *  - `testProtect` (switch `testProtect`): packages/agent-runtime/src/guards/test-protect.ts over the session's record
 *    (../../test-guard: each turn's starting tree, the tests the session created), opened by a card a PERSON approved
 *    for the session, its lead or its workers (../../tests-first/test-changes.ts), or declared by the session to follow
 *    the behaviour change its person asked for (../../test-guard/follow.ts: `declare_test_update`, the person's words
 *    checked, switch `testsFollowRequest`). The turn's first tool call takes the turn's starting tree.
 *    Reproduction-first's edit gate rides the same seam under its own switch `reproFirst` (the loop asks the seam while
 *    either is on, ../../repro-first/access.ts › reproEditGate).
 *  - stop gates `tests` (switch `testProtect`: the protected files against the turn's start, shell edits included; a
 *    change a pending card covers ends the turn waiting on it) and
 *    `repro` (switch `reproFirst`: a bug turn does not end with the fix open).
 *  - a starting-context part under the composer's `rules` slot: the tests-first phase (while `testProtect` is on) and
 *    the open bug fix (while `reproFirst` is on). With both off it says nothing, so `baseline` adds nothing; on a Claude
 *    Code run it says nothing either (its own edits pass none of these seams yet: the CLAUDE lane's hooks).
 *
 * The tools (`propose_test_change`, `list_test_changes`, `submit_repro`, `could_not_reproduce`, `get_repro`) are the
 * server's tool sets (../../tools/index.ts › serverToolSets): left out under a benchmark arm that turns their switch
 * off, and refusing while the project's switch is off.
 */
import { createTestProtect, hostExistedAtStart } from '@cuckcode/agent-runtime';
import { ALLOW, type StartContextSlot, type TestProtectPort } from '@cuckcode/agent-runtime/quality';
import type { Principal } from '../../../core/auth/principal.ts';
import type { AppServices } from '../../../core/module.ts';
import { modulesRun } from '../../../core/running-modules.ts';
import { reproEditGate, reproFirstFor, reproStartText, reproStopGate } from '../../repro-first/access.ts';
import { testGuardFor, type TestGuardWiring } from '../../test-guard/access.ts';
import { followedTestsFor } from '../../test-guard/follow.ts';
import { testsStopGate } from '../../test-guard/service.ts';
import { testsFirstFor } from '../../tests-first/access.ts';
import { testsFirstBrief } from '../../tests-first/service.ts';
import { testChangeCards } from '../../tests-first/test-changes.ts';
import { projectSwitches } from '../wiring.ts';
import type { QualityLane } from './types.ts';

/** The label of the lane's part of the starting context. */
export const TEST_MODES_LABEL = 'Test modes';

/**
 * Test protection for `principal`'s sessions, with the person's approved cards and the session's record, plus repro
 * first's edit gate. `guard`: the record this wiring shares with its `tests` stop gate (one is made when not given).
 */
export function testProtectFor(
  services: AppServices,
  principal: Principal,
  guard: TestGuardWiring = testGuardFor(services, principal),
): TestProtectPort {
  const cards = testChangeCards(services, principal);
  const protect = createTestProtect({
    approved: (session) => cards.approvedPaths(session.id),
    // The tests declared to follow the person's asked-for change (declare_test_update), while the project lets them.
    followed: (session) => followedTestsFor(services, principal, guard, session),
    testGlobs: (session) => guard.testGlobs(session.id),
    // The turn's starting tree when this host has one; else the tool host now (a file git counts deleted included).
    existedAtStart: async (call, path) =>
      (await guard.existedAtStart(call.session.id, path).catch(() => null)) ?? hostExistedAtStart(call, path),
    created: guard.created,
  });
  const repro = modulesRun(services, ['repro-first']) ? reproFirstFor(services, principal) : null;
  return {
    async check(call) {
      const switches = call.switches ?? (await projectSwitches(services, principal, call.session.projectId, call.session.id));
      if (switches.testProtect) {
        // The turn's first tool call (any tool, before it runs) fixes the tree the turn started from.
        await guard.turnBase(call.session.id).catch(() => null);
        const verdict = await protect.check({ ...call, switches });
        if (!verdict.allow) return verdict;
      }
      return repro !== null && switches.reproFirst ? reproEditGate(repro, principal, call) : ALLOW;
    },
    assertionFlags: (change) => protect.assertionFlags(change),
  };
}

/** The phase of each test mode on, at the start of a turn (the composer's `rules` slot, placed after its own rules). */
export function testModesSlot(services: AppServices, principal: Principal): StartContextSlot {
  return {
    id: 'rules',
    switch: null,
    async render({ session, switches, engine }) {
      if (engine === 'claude-code') return null;
      const parts: string[] = [];
      if (switches.testProtect && modulesRun(services, ['tests-first'])) {
        const row = await testsFirstFor(services, principal).rows.row(session.id);
        if (row !== null) parts.push(testsFirstBrief(row.record, row.refusal));
      }
      if (switches.reproFirst && modulesRun(services, ['repro-first'])) {
        const text = await reproStartText(reproFirstFor(services, principal), session.id);
        if (text !== null) parts.push(text);
      }
      if (parts.length === 0) return null;
      return { label: TEST_MODES_LABEL, text: [`# ${TEST_MODES_LABEL}`, '', ...parts].join('\n') };
    },
  };
}

export const testsQuality: QualityLane = (services, principal) => {
  const guard = testGuardFor(services, principal);
  const cards = testChangeCards(services, principal);
  return {
    testProtect: testProtectFor(services, principal, guard),
    stopGates: [
      testsStopGate(
        () => guard,
        (sessionId) => cards.approvedPaths(sessionId),
        ({ projectId, id }) => projectSwitches(services, principal, projectId, id),
        (sessionId) => cards.pendingCards(sessionId),
        async (session) => (await followedTestsFor(services, principal, guard, session)).paths,
      ),
      ...(modulesRun(services, ['repro-first'])
        ? [reproStopGate(() => reproFirstFor(services, principal), principal)]
        : []),
    ],
    startSlots: [testModesSlot(services, principal)],
  };
};
