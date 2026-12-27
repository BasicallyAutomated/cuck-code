/**
 * The Spending tab's strings shown before its catalog (./spend.ts) loads: the module's name and one-line
 * description (the rail, the palette, other hosts) and the "Open Spending" link other pages show. Part of the
 * start-up catalog (./core.ts); same namespace, so the keys read `spend.…` either way. A paused session's banner has
 * its own module (./spend-parked.ts), which loads with the Code tab.
 */
export const spendManifestCopy = {
  /** Data shown as it is (a project's or a model's name in a button or a label). */
  verbatim: '{text}',
  views: { spend: 'Spending' },
  viewDescriptions: { spend: 'What the AI costs by project, system, model and account, and the limits on it' },
  /** The link to the Spending tab from Settings › Governance › Costs and the AI-accounts report. */
  open: 'Open Spending',
} as const;
