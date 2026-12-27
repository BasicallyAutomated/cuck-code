/**
 * Copy of the Code tab's Resources panel (src/features/code/views/resources): the databases and deployments linked
 * to a project, read-only, with a link to the Databases tab. Names and notes are data.
 */
export const projectResources = {
  label: 'Resources',
  intro: 'Databases and deployments linked to this project. Its chats are told about them and their notes.',
  regionLabel: 'Linked resources',
  listLabel: 'Linked databases and deployments',
  errorTitle: 'Couldn’t load linked resources',
  empty: {
    title: 'Nothing linked yet',
    description: 'Link a database or a deployment to this project in the Databases tab.',
  },
  databases: 'Databases',
  deployments: 'Deployments',
  engine: { sqlite: 'SQLite', postgres: 'PostgreSQL' },
  manage: 'Manage in Databases',
} as const;
