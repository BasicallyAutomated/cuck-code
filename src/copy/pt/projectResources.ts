/** Portuguese: the `projectResources` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const projectResources = {
  label: 'Recursos',
  intro:
    'Bancos de dados e implantações vinculados a este projeto. Os chats dele são informados sobre eles e suas notas.',
  regionLabel: 'Recursos vinculados',
  listLabel: 'Bancos de dados e implantações vinculados',
  errorTitle: 'Não foi possível carregar os recursos vinculados',
  empty: {
    title: 'Nada vinculado ainda',
    description: 'Vincule um banco de dados ou uma implantação a este projeto na aba Bancos de dados.',
  },
  databases: 'Bancos de dados',
  deployments: 'Implantações',
  engine: { sqlite: 'SQLite', postgres: 'PostgreSQL' },
  manage: 'Gerenciar em Bancos de dados',
} as const satisfies Translation<Catalog['projectResources']>;
