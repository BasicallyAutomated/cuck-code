/**
 * Copy owned by the diff reviewer's findings (A5.48): the Review panel's findings section
 * (src/features/code/views/review/findings). Loads with the Code tab.
 */
export const codeReview = {
  title: 'Reviewer findings',
  intro:
    'A second model read only the task and the diff, never the agent’s conversation, and every finding had to survive an attempt to refute it. Confirm what is real and dismiss what is not: dismissals lower its precision here, and under {floor}% it sends back only its more severe findings.',
  regionLabel: 'What the reviewer found in this project',
  errorTitle: 'Couldn’t load the reviewer’s findings',
  loading: 'Loading the findings…',
  empty: {
    title: 'Nothing reviewed yet',
    description:
      'The reviewer runs at the end of a turn that changed files, while its switch is on for this project. Its findings show here.',
  },
  precision: {
    known: 'Precision here: {percent}% of the latest {decided} decided',
    unknown: 'Precision not known yet: {decided} of {min} findings decided',
    threshold: {
      low: 'It sends back findings of every severity.',
      medium: 'Its precision is under the floor: it sends back medium and high findings only.',
      high: 'Its precision is low: it sends back high findings only.',
    },
  },
  show: {
    label: 'Show',
    open: 'For you',
    all: 'All',
  },
  noneOpen: 'Nothing waits for your decision.',
  where: '{path}:{line}',
  severity: {
    high: 'High',
    medium: 'Medium',
    low: 'Low',
  },
  fate: {
    returned: 'Sent back',
    repeated: 'Still there',
    refuted: 'Refuted',
    unanchored: 'Outside the change',
    belowThreshold: 'Under the threshold',
    capped: 'Not checked (over the cap)',
  },
  decision: {
    confirmed: 'Confirmed',
    dismissed: 'Dismissed',
  },
  reason: 'Why: {reason}',
  model: 'Reviewed by {model}',
  coderNote: 'The agent said: {note}',
  lastRun: {
    truncated: 'The latest review read only part of the change: the diff was cut to fit, so its result is partial.',
    noDiff: 'The latest review had no diff to read: the turn changed files, but nothing differs from where it started.',
  },
  confirm: 'Confirm',
  dismiss: 'Dismiss',
  confirmLabel: 'Confirm the finding in {where}',
  dismissLabel: 'Dismiss the finding in {where}',
  decided: 'Decision saved',
  decideFailed: 'The decision was not saved',
} as const;
