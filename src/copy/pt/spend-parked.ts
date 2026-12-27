/** Portuguese: the `spendParked` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const spendParked = {
  region: 'Pausado por um limite de gastos',
  title: 'Pausado: o limite de {scope} foi atingido',
  line: {
    usd: {
      day: '{spent} de {amount} hoje.',
      week: '{spent} de {amount} nesta semana.',
      month: '{spent} de {amount} neste mês.',
    },
    tokens: {
      day: '{spent} de {amount} tokens hoje.',
      week: '{spent} de {amount} tokens nesta semana.',
      month: '{spent} de {amount} tokens neste mês.',
    },
  },
  resets: 'Ele é reiniciado {when}.',
  raise: 'Aumentar o limite',
  resume: 'Retomar até o reinício',
  resumeFailed: 'Não foi possível retomar o trabalho',
} as const satisfies Translation<Catalog['spendParked']>;
