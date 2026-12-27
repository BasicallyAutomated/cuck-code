/** Spanish: the `spendParked` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const spendParked = {
  region: 'En pausa por un límite de gasto',
  title: 'En pausa: se alcanzó el límite de {scope}',
  line: {
    usd: {
      day: '{spent} de {amount} hoy.',
      week: '{spent} de {amount} esta semana.',
      month: '{spent} de {amount} este mes.',
    },
    tokens: {
      day: '{spent} de {amount} tokens hoy.',
      week: '{spent} de {amount} tokens esta semana.',
      month: '{spent} de {amount} tokens este mes.',
    },
  },
  resets: 'Se reinicia {when}.',
  raise: 'Subir el límite',
  resume: 'Reanudar hasta que se reinicie',
  resumeFailed: 'No se pudo reanudar el trabajo',
} as const satisfies Translation<Catalog['spendParked']>;
