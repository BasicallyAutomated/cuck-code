/** Portuguese: the `databaseChange` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const databaseChange = {
  operation: { insert: 'Inserir uma linha', update: 'Atualizar uma linha', delete: 'Excluir uma linha' },
  engine: { sqlite: 'SQLite', postgres: 'PostgreSQL' },
  where: '{table} em {database} ({engine})',
  statement: 'Executa ao aplicar, exatamente assim',
  changes: 'O que muda',
  column: 'Coluna',
  now: 'Agora',
  after: 'Depois de aplicar',
  unchanged: 'sem alteração',
  changed: 'Muda',
  deleted: 'Excluída',
  null: 'NULL',
  noRow: 'A linha não existia quando isto foi enviado: aplicar não muda nada.',
} as const satisfies Translation<Catalog['databaseChange']>;
