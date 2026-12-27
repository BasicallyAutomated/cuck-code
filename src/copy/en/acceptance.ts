/**
 * Copy owned by the acceptance panel (src/features/code/views/acceptance; round two, A5.46): the project's
 * acceptance list in `.cuck/acceptance.json`, what the server ran to check each item, the frozen spec and the agent's
 * proposed changes waiting for a person.
 */
export const acceptance = {
  verbatim: '{text}',
  label: 'Acceptance',
  title: 'Acceptance list',
  regionLabel: 'The project’s acceptance items, their runs and the proposed changes',
  errorTitle: 'Couldn’t load the acceptance list',
  empty: {
    title: 'No acceptance list yet',
    description:
      'Add .cuck/acceptance.json to the repository: the items that must pass when the work is done, each with the command that checks it. The agent then marks items passing only by running them.',
  },
  invalid: 'The file is not an acceptance list: {error}',
  summary: '{passing} of {total} items pass',
  enforced: 'Only a run counts: an item marked passing by hand, or with changed criteria, does not.',
  notEnforced:
    'The file is taken as written. Switch on “acceptance list” in the project’s quality settings to count only runs.',
  commands: {
    init: 'Init: {command}',
    smoke: 'Smoke check: {command}',
    changed: 'The file’s init or smoke command differs from the approved one; sessions run the approved one.',
  },
  items: { title: 'Items' },
  state: {
    passing: 'Passing',
    failing: 'Failing',
    unverified: 'Unverified',
    unapproved: 'Unapproved',
    missing: 'Missing',
  },
  stateHint: {
    unverified: 'Marked passing in the file, with no run behind it.',
    unapproved: 'Its criteria changed without a person approving them.',
    missing: 'Approved, then taken out of the file without a card: it counts as failing.',
  },
  verify: { command: 'Checked by {command}', check: 'Checked by the definition of done’s check “{check}”' },
  run: {
    passed: 'Last run passed',
    failed: 'Last run failed (exit {code})',
    unfinished: 'Last run did not finish',
    never: 'Never run',
    show: 'Show the output of {id}’s last run',
    hide: 'Hide the output of {id}’s last run',
  },
  spec: {
    title: 'Frozen spec',
    show: 'Show the spec',
    hide: 'Hide the spec',
    changed: 'The spec in the repository was changed since it was adopted; this is the adopted copy.',
  },
  proposals: {
    title: 'Proposed changes',
    none: 'No changes are waiting.',
    pending: 'Waiting for you',
    accepted: 'Accepted',
    dropped: 'Dropped',
    add: 'Add {id}: {title}',
    change: 'Change {id}: {title}',
    remove: 'Remove {id}',
    init: 'Set the init command: {command}',
    smoke: 'Set the smoke check: {command}',
    initNone: 'Remove the init command',
    smokeNone: 'Remove the smoke check',
    accept: 'Accept',
    drop: 'Drop',
    readOnly: 'You can read this project but not change its list.',
    failed: 'Couldn’t answer the proposal',
  },
} as const;
