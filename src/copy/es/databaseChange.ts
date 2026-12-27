/** Spanish: the `databaseChange` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const databaseChange = {
  operation: { insert: 'Insertar una fila', update: 'Actualizar una fila', delete: 'Eliminar una fila' },
  engine: { sqlite: 'SQLite', postgres: 'PostgreSQL' },
  where: '{table} en {database} ({engine})',
  statement: 'Se ejecuta al aplicar, tal cual',
  changes: 'Qué cambia',
  column: 'Columna',
  now: 'Ahora',
  after: 'Después de aplicar',
  unchanged: 'sin cambios',
  changed: 'Cambia',
  deleted: 'Eliminada',
  null: 'NULL',
  noRow: 'La fila no existía cuando se presentó: aplicar no cambia nada.',
} as const satisfies Translation<Catalog['databaseChange']>;
