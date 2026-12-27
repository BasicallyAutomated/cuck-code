/** Spanish: the `projectResources` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const projectResources = {
  label: 'Recursos',
  intro:
    'Bases de datos y despliegues vinculados a este proyecto. Sus chats reciben información sobre ellos y sus notas.',
  regionLabel: 'Recursos vinculados',
  listLabel: 'Bases de datos y despliegues vinculados',
  errorTitle: 'No se pudieron cargar los recursos vinculados',
  empty: {
    title: 'Aún no hay nada vinculado',
    description: 'Vincula una base de datos o un despliegue a este proyecto en la pestaña Bases de datos.',
  },
  databases: 'Bases de datos',
  deployments: 'Despliegues',
  engine: { sqlite: 'SQLite', postgres: 'PostgreSQL' },
  manage: 'Gestionar en Bases de datos',
} as const satisfies Translation<Catalog['projectResources']>;
