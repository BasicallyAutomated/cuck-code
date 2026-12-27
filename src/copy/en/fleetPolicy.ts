/**
 * Copy owned by the fleet policy panel (ledger A3.15-A3.17): tags, change rules, idle-only machines and what each
 * worker reported about itself. The server sends facts (src/api/contract/fleet-policy.ts); these sentences word them.
 */
export const fleetPolicy = {
  title: 'Machine policy',
  intro:
    'Tag a machine, say when its person is away, and see what each machine reported about itself. A change is previewed first: nothing moves until you apply it.',
  regionLabel: 'Machine tags, hours and capabilities',
  errorTitle: 'Couldn’t load the machine policy',
  empty: {
    title: 'No machines to set a policy for',
    description: 'Machines appear here once they connect.',
  },
  machine: {
    tags: 'Tags',
    noTags: 'No tags',
    edit: 'Edit policy',
    editLabel: 'Edit the policy of {machine}',
    offline: 'Offline',
    asks: 'Every action asks',
    kiosk: 'Takes no work',
  },
  idle: {
    off: 'Takes work at any time',
    only: 'Only while its person is away ({minutes} min without input, a locked screen, or outside their hours)',
    away: 'Away now',
    present: 'At the machine now',
    unknown: 'Not reported (counts as at the machine)',
  },
  capabilities: {
    none: 'This machine has not reported what it is yet.',
    line: '{os} · {arch} · {cores} cores · {memory}',
    gpu: 'GPU: {gpus}',
    noGpu: 'No GPU reported',
  },
  rules: {
    title: 'Change rules',
    none: 'No tag carries a rule.',
    ask: '{tag}: every action asks, whatever the person’s mode.',
    window: '{tag}: changes only {days}, {from} to {to} ({zone}).',
    edit: 'Edit rules',
    add: 'Add a rule',
    remove: 'Remove rule for {tag}',
    dialogTitle: 'Change rules',
    dialogDescription:
      'A rule belongs to a tag. “Every action asks” forces ask mode on machines with the tag; “Only in a window” holds work until the window opens.',
    tag: 'Tag',
    requires: 'Rule',
    requiresAsk: 'Every action asks',
    requiresWindow: 'Only in a window',
    zone: 'Time zone',
    days: 'Days',
    from: 'From',
    to: 'To',
    preview: 'Preview',
    apply: 'Apply',
    saveFailed: 'Couldn’t save the rules.',
  },
  dialog: {
    title: 'Policy of {machine}',
    description:
      'Preview shows what would move and applies nothing. Apply stays off until the preview matches what you set.',
    knownTags: 'Tags',
    newTag: 'Another tag',
    newTagHint: 'Lower-case words, letters, digits and dashes; at most 8 tags.',
    addTag: 'Add tag',
    kioskNote: 'A kiosk is never a target: it takes no work until this tag is removed.',
    idleOnly: 'Take work only while its person is away',
    idleMinutes: 'Away after (minutes without input)',
    preview: 'Preview',
    apply: 'Apply',
    saveFailed: 'Couldn’t save the policy.',
    previewFailed: 'Couldn’t preview the change.',
  },
  dryRun: {
    title: 'What would move',
    nothing: 'Nothing would move or wait.',
    notApplied: 'Nothing has been applied.',
    running: {
      keepsRunning: '{job} on {machine} keeps running; the machine takes no new work.',
      nowAsks: '{job} on {machine}: every action from now on asks.',
      both: '{job} on {machine} keeps running; every action from now on asks.',
    },
    queued: {
      moves: '{job} would go to {to} instead of {from}.',
      waits: '{job} would wait: {reason}',
      unblocked: '{job} could start on {to}.',
    },
    anywhere: 'any machine',
  },
} as const;
