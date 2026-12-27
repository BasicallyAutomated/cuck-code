/**
 * Copy for a session paused by a spending limit (src/app/spend/SpendParkedBanner.tsx): the Code tab draws the
 * banner and the Spending tab resumes limits, so both load this module with their code.
 */
export const spendParked = {
  region: 'Paused by a spending limit',
  title: 'Paused: the limit on {scope} is reached',
  line: {
    usd: {
      day: '{spent} of {amount} today.',
      week: '{spent} of {amount} this week.',
      month: '{spent} of {amount} this month.',
    },
    tokens: {
      day: '{spent} of {amount} tokens today.',
      week: '{spent} of {amount} tokens this week.',
      month: '{spent} of {amount} tokens this month.',
    },
  },
  resets: 'It resets {when}.',
  raise: 'Raise limit',
  resume: 'Resume until the window resets',
  resumeFailed: 'Couldn’t resume the work',
} as const;
