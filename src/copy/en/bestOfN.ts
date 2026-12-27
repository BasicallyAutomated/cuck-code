/**
 * Copy owned by Best-of-N (src/features/code/views/best-of-n): the attempt cards for a task worked by two or three
 * agents on their own branches, scored by the verifier, one picked.
 */
export const bestOfN = {
  runs: 'Attempts on hard tasks',
  empty: {
    title: 'No attempts yet',
    description:
      'A task marked hard, or one that failed once, can be worked by two or three agents at once; their attempts show here.',
  },
  errorTitle: 'The attempts could not be loaded',
  pickFailed: 'The attempt could not be picked',
  label: 'Attempts',
  regionLabel: 'Attempts on {task}',
  reason: { hard: 'Marked hard', failed_attempt: 'After a failed attempt' },
  summary: '{count} attempts · {spent} of {cap}',
  attemptLabel: 'Attempt {name}',
  branch: 'Branch {branch}',
  model: 'Model {model}',
  defaultModel: 'The project’s model',
  spent: 'Spent {amount}',
  status: {
    working: 'Working',
    verifying: 'Being checked',
    passed: 'Passed',
    failed: 'Failed',
    picked: 'Picked',
    not_picked: 'Not picked',
    stopped: 'Stopped',
    capped: 'Stopped at the budget',
  },
  verdict: { pending: 'Not checked yet', passed: 'The verifier agrees', failed: 'The verifier does not agree' },
  recommended: 'Recommended',
  pick: 'Pick this attempt',
  pickLabel: 'Pick {name}',
  onlyVerified: 'Only an attempt the verifier agrees with can be picked.',
  cleanup: 'The other branches are kept until {time}, then removed.',
  runStatus: {
    running: 'Attempts are working',
    awaiting_pick: 'Waiting for a pick',
    picked: 'One attempt picked',
    closed: 'Finished',
  },
} as const;
