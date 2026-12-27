/** Spanish: the `states` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const states = {
  loading: 'Cargando…',
  loadingSection: 'Cargando {section}',
  empty: 'Aún no hay nada aquí',
} as const satisfies Translation<Catalog['states']>;
