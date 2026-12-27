/**
 * The workbench's own words (src/app/workbench): the Lab's navigation groups and what a host says about modules it
 * does not show. Part of the start-up catalog (./core.ts): every host (the Lab, an owner's page, a promoted tab, the
 * settings dialog, the admin console) reads it, and the groups name the Lab's navigation before the Lab loads.
 */
export const workbench = {
  /** The Lab's navigation groups (src/app/workbench/groups.ts), in order. */
  groups: {
    build: 'Build',
    knowledge: 'Knowledge',
    models: 'Models',
    evaluate: 'Evaluate & train',
    orchestrate: 'Orchestrate',
    observe: 'Observe',
    govern: 'Govern',
    /** Dev and e2e builds only. */
    developer: 'Developer',
  },
  /** While a module's code arrives. */
  loading: 'Loading this section',
  /** On an owner's page: its modules that live somewhere else now, a link to each. */
  elsewhere: {
    title: 'Set up your AI',
    description: 'Your assistants, prompts, knowledge and the rest of your AI setup. Each one opens where it lives.',
    /** The links' list name. */
    label: 'Where your AI setup lives',
    /** A link's hint when the module is in the Lab. */
    inLab: 'In the Lab',
    /** …in the settings dialog. */
    inSettings: 'In Settings',
    /** …in the admin console. */
    inAdmin: 'In the admin console',
    /** …in its own tab. */
    inTab: 'In its own tab',
  },
} as const;
