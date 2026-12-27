/**
 * Copy owned by the approvals feature (the center, its filters and shortcuts, Settings › Approvals). Every
 * user-visible string comes from the catalog. What the manifest shows before this loads: ./approvals.manifest.ts.
 */
export const approvals = {
  /** Accessible name of the page's StateView region: never the page title (the page itself is a region by that name). */
  regionLabel: 'Approval requests',
  errorTitle: 'Couldn’t load approvals',
  empty: {
    title: 'Nothing is waiting for you',
    description: 'When an agent, an automation or a plugin asks before it acts, the request shows up here.',
  },
  emptyHistory: {
    title: 'No decisions yet',
    description: 'Requests you or your team approved, rejected or let expire show up here.',
  },
  noMatch: {
    title: 'No requests match these filters',
    clear: 'Clear filters',
  },
  summary: {
    pending: { one: '{count} waiting', other: '{count} waiting' },
    mine: { one: '{count} assigned to you', other: '{count} assigned to you' },
    high: { one: '{count} high risk', other: '{count} high risk' },
  },
  view: {
    label: 'Show',
    pending: 'Waiting',
    history: 'History',
  },
  filters: {
    /** The one Filter button beside Waiting / History (A2.40), with how many filters are on. */
    button: 'Filter',
    buttonCount: 'Filter · {count}',
    label: 'Filters',
    any: 'Any',
    /** A value of the requests (a source, a tool, an agent's name): data. */
    value: '{value}',
    source: 'Source',
    requester: 'Agent or model',
    tool: 'Tool',
    risk: 'Risk',
    age: 'Age',
    ages: {
      any: 'Any time',
      hour: 'Last hour',
      day: 'Last 24 hours',
      week: 'Last 7 days',
    },
    assignee: 'Assigned to',
    assignees: {
      me: 'Me',
      anyone: 'Anyone',
    },
    group: 'Group by run',
    clear: 'Clear filters',
  },
  list: {
    label: 'Requests',
    noRun: 'Not part of a run',
    run: 'Run: {title}',
  },
  detail: {
    label: 'Request',
    choose: 'Choose a request to read it here. Keys: J and K move, A approves, R rejects.',
    position: 'Request {index} of {total}',
    previous: 'Previous request',
    next: 'Next request',
    back: 'All requests',
    chat: 'Open the conversation',
    missing: 'This request is no longer in the list.',
  },
  bulk: {
    approved: { one: '{count} request approved', other: '{count} requests approved' },
    rejected: { one: '{count} request rejected', other: '{count} requests rejected' },
    refused: { one: '{count} request couldn’t be decided', other: '{count} requests couldn’t be decided' },
    failed: 'Couldn’t send the decisions',
  },
  shortcuts: {
    next: 'Next request',
    previous: 'Previous request',
    approve: 'Approve the request',
    reject: 'Reject the request',
    edit: 'Edit before approving',
    comment: 'Write a comment',
    select: 'Select the request',
  },
  settings: {
    regionLabel: 'Approval settings',
    errorTitle: 'Couldn’t load the approval settings',
    policies: {
      title: 'Trust policies',
      description:
        'How much each model, agent or tool may do without asking. Your own policies take precedence over the app’s defaults.',
      org: 'App default: {name}',
      user: 'Yours: {name}',
      everyone: 'Everyone',
      saved: 'Trust policy saved',
      failed: 'Couldn’t save the trust policy',
      save: 'Save',
      reset: 'Undo changes',
      readOnly: 'Only the app’s owner can change these policies.',
    },
    modes: {
      title: 'Coding permission modes',
      description: 'A coding session’s permission mode is a trust level too:',
      row: '{mode}: {level}',
    },
    routing: {
      title: 'Routing',
      description: 'Who decides when you can’t, and what happens when nobody answers.',
      saved: 'Routing saved',
      failed: 'Couldn’t save the routing',
    },
  },
} as const;
