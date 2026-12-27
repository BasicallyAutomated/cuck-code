/**
 * Settings › Claude Code connections (src/app/mcp-connections): the person's links to this app's MCP endpoint, made
 * in Claude Code (or another MCP client). Was the Developers tab's `developers.mcp` (L.11 removed the tab; the
 * connections are the kept `mcp` module's). Part of the start-up catalog (./core.ts): the section is the shell's.
 */
export const mcpConnections = {
  settingsTitle: 'Claude Code connections',
  /** A name the person or the data gave (an organisation's, a connection's). */
  dataName: '{name}',
  intro:
    'Link Claude Code, or another MCP client, to this app. It acts as you, only in the projects you choose. It can always read; it changes something only with a scope you turn on here.',
  endpointLabel: 'Server address',
  endpointDescription: 'Give this address to the client, with the connection’s token.',
  regionLabel: 'Claude Code connections',
  errorTitle: 'Couldn’t load your connections',
  empty: {
    title: 'No connections yet',
    description: 'Add one, then give Claude Code its token. A new connection can only read.',
  },
  add: 'Add a connection',
  listLabel: 'Connections',
  clients: { claudeCode: 'Claude Code', claudeAi: 'claude.ai', other: 'Another MCP client' },
  readOnly: 'Read only',
  canChange: { one: 'May change {count} thing', other: 'May change {count} things' },
  projects: { one: 'Only {count} project', other: 'Only {count} projects' },
  allProjects: 'Every project there',
  lastUsed: 'Last used',
  neverUsed: 'Not used yet',
  alwaysReadOnly: 'A claude.ai connection is always read-only, so a personal Claude account never changes your work.',
  writesForbidden: 'This app does not allow write scopes: its connections can only read.',
  scopes: {
    title: 'What {label} may change',
    description: 'Each is off until you turn it on, and turning one on asks you to confirm it’s you.',
    projectsWrite: 'Change projects',
    projectsWriteDescription: 'Rename a project, and set its test command (that one asks you first).',
    sessions: 'Start and steer agent sessions',
    sessionsDescription: 'Kept apart from project changes. No tool uses it yet.',
    machines: 'Use machines',
    machinesDescription: 'Direct and Full access on workers. Kept apart. No tool uses it yet.',
    memory: 'Write shared memory',
    memoryDescription:
      'Remember, correct and forget notes, and update the project documents. Claude Code’s memory joins this app’s.',
    groupTitle: 'Write scopes',
  },
  revoke: 'Revoke',
  revokeConfirm: {
    title: 'Revoke {label}?',
    description: 'Its token stops working at once. Claude Code has to be linked again to reach this app.',
    confirm: 'Revoke',
  },
  dialog: {
    title: 'Add a connection',
    submit: 'Add',
    labelLabel: 'Name',
    labelPlaceholder: 'Claude Code on my laptop',
    clientLabel: 'Client',
    labelRequired: 'Give the connection a name.',
    projectsLabel: 'Projects it reaches',
    projectsDescription: 'It sees only these projects on this computer, nothing else.',
    projectsRequired: 'Choose at least one project.',
  },
  created: {
    title: 'Connection added',
    token: 'Connection token',
    command: 'Command to add it to Claude Code',
    done: 'Done',
    commandTemplate: "claude mcp add --transport http {name} {url} --header 'Authorization: Bearer {token}'",
  },
  policy: {
    title: 'Write scopes in this app',
    toggle: 'Forbid write scopes',
    description: 'When on, every connection to this app can only read here, and no one can grant it more.',
  },
  saveFailed: 'The connection wasn’t changed',
} as const;
