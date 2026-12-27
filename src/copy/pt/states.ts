/** Portuguese: the `states` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const states = {
  loading: 'Carregando…',
  loadingSection: 'Carregando {section}',
  empty: 'Ainda não há nada aqui',
} as const satisfies Translation<Catalog['states']>;
