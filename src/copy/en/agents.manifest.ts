/**
 * The agents feature's strings its manifest shows before its tab's catalog (./agents.ts) loads: palette commands,
 * settings section titles, notification kinds. Part of the start-up catalog (./core.ts); the rest of the `agents`
 * namespace loads with the tab (the manifest's `copy`). Same namespace, so the keys read `agents.…` either way.
 */
export const agentsManifestCopy = {
  commands: {
    newRun: 'Start a background run',
    newRunKeywords: 'agent task research long job',
    memory: 'Manage memory',
    addConnector: 'Add a connector',
    addConnectorKeywords: 'mcp server integration tools',
  },
  personalization: {
    title: 'Personalization',
  },
  import: {
    title: 'Import conversations',
  },
  /**
   * The workbench modules' names (src/features/agents/modules.ts): the Lab's navigation, a promoted tab and the
   * palette show them before this tab's catalog loads.
   */
  views: {
    runs: 'Runs',
    assistants: 'Assistants',
    spaces: 'Spaces',
    knowledge: 'Knowledge',
    prompts: 'Prompts',
    memory: 'Memory',
    connectors: 'Connectors',
    tools: 'Tools',
  },
  /** One line under each module's name in the Lab's section list (phones). */
  viewDescriptions: {
    runs: 'Start long tasks and follow them in the background',
    assistants: 'Presets with their own instructions, tools and model',
    spaces: 'Shared instructions and files for a set of chats',
    knowledge: 'Documents the assistant can search',
    prompts: 'Save, share and reuse prompts',
    memory: 'Everything the assistant remembers, in detail',
    connectors: 'Servers that give the assistant more tools',
    tools: 'What the assistant may use, and when it asks first',
  },
  /** Settings › What the AI remembers about you (every user, wherever the Memory module lives). */
  aboutYou: {
    title: 'What the AI remembers about you',
  },
} as const;
