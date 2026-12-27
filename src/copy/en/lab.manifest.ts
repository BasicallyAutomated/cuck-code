/**
 * The lab feature's strings its manifest shows before its tab's catalog (./lab.ts) loads: its workbench modules'
 * names and one-line descriptions (the palette, a promoted tab, another host's links) and its navigation's name
 * (the shell reserves the Lab's sidebar while the Lab loads). Part of the start-up catalog (./core.ts); the rest of
 * the `lab` namespace loads with the tab. Same namespace, so the keys read `lab.…` either way.
 */
export const labManifestCopy = {
  /** The Lab's section navigation (WorkbenchNav): its landmark's name. */
  navLabel: 'Lab sections',
  /** The lab feature's own modules (src/features/lab/modules.ts). */
  views: {
    traces: 'Traces',
    experiments: 'Experiments',
    evals: 'Evals',
    compare: 'Compare',
    /** Dev and e2e builds only: flags, analytics and tours. */
    platform: 'Platform',
  },
  /** One line under each module's name in the Lab's section list (phones). */
  viewDescriptions: {
    traces: 'Latency, errors and every request the assistant handled',
    experiments: 'What is being tried, how far it is rolled out',
    evals: 'Test suites to run before you change anything',
    compare: 'One prompt, two or three models side by side',
    platform: 'Remote flags, analytics events and tours',
  },
} as const;
