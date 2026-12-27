/**
 * A small ledger-style plan with every shape the board reads: waves in parentheses, phases from `####` headings,
 * blockers of each kind, an answered question, sections that hold nothing owed, and a done line that waits on nothing.
 * The counts the proofs recount by hand are in the comments here.
 */
import type { LaneFact, QuestionFact } from '../../../server/features/progress/board.ts';

export const QUESTION_ID = 'batch-aa-q1';
export const BATCH_ID = 'batch-aa';

/**
 * Lines owed: 9 (done 4, left 5). Waves: W2 3 (done 2), W3 4 (done 1), none 2 (done 1). Phases: A1 3 (done 3), A2 4
 * (done 1), A3 2 (done 0). Blocked (open lines with an unresolved clause): A2.2 (a question), A2.3 (a machine), A3.1
 * (a lane, A2.2 is open), A3.2 (a person) = 4. A2.4 waits on A1.1, which is done: resolved, so it is not blocked.
 */
export const LEDGER = `# Fixture ledger

Intro prose that is not a line: - [ ] **X.0** this is inside a paragraph, not at the margin.

## The ledger

### Part A: the app

#### A1: The app (done)
- [x] **A1.1** First line (W2)
- [x] **A1.2** Second line (W2; was 1.2)
  - done 2026-11-10: it shipped
- [x] **A1.3** Third line, no wave

#### A2: The agent
- [x] **A2.1** The fourth done line (W3)
- [ ] **A2.2** Needs a decision (W3)
  - blocked on question ${QUESTION_ID}: which preset is the default
- [ ] **A2.3** Needs hardware (W3)
  - blocked on the macOS VM being brought up for the memory proof; the rest is built
- [ ] **A2.4** Was waiting on a finished line (W2)
  - blocked on A1.1, which is done now

#### A3: Machines
- [ ] **A3.1** Waits for another lane (W3)
  - blocked on A2.2 (the decision)
- [ ] **A3.2** Waits for the owner
  - blocked on the owner's go-ahead for the licence
  - was blocked on cc99 once, and is not now

### Retired (not owed)
- [ ] **R.1** A retired line that must not count
### Intake (not owed)
- [ ] **I.1** An intake line that must not count
`;

const NOW = Date.parse('2026-11-16T12:00:00.000Z');
export const clock = { now: NOW };

export const LANES: readonly LaneFact[] = [
  {
    id: 'lane-live',
    title: 'A2.2 the decision flow',
    branch: 'cc/live',
    status: 'active',
    sessionIds: ['s-live'],
    updatedAt: NOW - 3 * 3_600_000,
    lastEventAt: NOW - 2 * 60_000,
    step: 'edit_file: server/x.ts',
  },
  {
    id: 'lane-quiet',
    title: 'A2.3 hardware',
    branch: 'cc/quiet',
    status: 'active',
    sessionIds: ['s-quiet'],
    updatedAt: NOW - 3 * 3_600_000,
    lastEventAt: NOW - 45 * 60_000,
    step: 'run_tests: tests/node/x',
  },
  {
    id: 'lane-ready',
    title: 'A1.3 waiting in the merge queue',
    branch: 'cc/ready',
    status: 'ready',
    sessionIds: [],
    updatedAt: NOW - 5 * 3_600_000,
    lastEventAt: null,
    step: null,
  },
];

export const QUESTION: QuestionFact = {
  batchId: BATCH_ID,
  questionId: QUESTION_ID,
  sessionId: 's-quiet',
  question: 'Which preset is the default for A2.2?',
  assumption: 'Assumed: Balanced',
  options: [
    { id: `${QUESTION_ID}-o1`, label: 'Full', recommended: false },
    { id: `${QUESTION_ID}-o2`, label: 'Balanced', recommended: true },
  ],
  blocking: false,
};
