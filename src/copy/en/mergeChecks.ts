/**
 * Copy owned by the fleet board's Merge checks panel (ledger A3.31): per merge, the gate checks it ran or skipped and
 * why. The reasons themselves are the selection's own words (changed files, test files, what a check reads).
 */
export const mergeChecks = {
  title: 'Merge checks',
  intro: 'What each merge into the integration branch ran, what it skipped, and why. The full gate runs once per wave.',
  regionLabel: 'Checks selected per merge',
  errorTitle: 'Couldn’t load the merge checks',
  unavailable: 'This app does not record merge checks yet.',
  empty: {
    title: 'No merges yet',
    description: 'Each merge’s checks appear here once it is gated.',
  },
  merge: '{title}',
  meta: '{rev} from {base} · {files} changed · {time}',
  ran: 'Ran {count}',
  skipped: 'Skipped {count}',
  run: 'Runs',
  skip: 'Skipped',
  scope: 'Scope: {scope}',
  showSkipped: 'Show skipped checks',
  hideSkipped: 'Hide skipped checks',
  waveOnly: 'Wave gate only: {checks}',
  outsideGate: 'Also owed, in jobs of their own: {checks}',
} as const;
