/** Portuguese copy for the Merge checks panel (src/copy/en/mergeChecks.ts). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const mergeChecks = {
  title: 'Verificações de merge',
  intro:
    'O que cada merge no ramo de integração executou, o que pulou e por quê. A verificação completa roda uma vez por onda.',
  regionLabel: 'Verificações escolhidas por merge',
  errorTitle: 'Não foi possível carregar as verificações de merge',
  unavailable: 'Este app ainda não registra as verificações de merge.',
  empty: {
    title: 'Ainda não há merges',
    description: 'As verificações de cada merge aparecem aqui depois que ele passa pela verificação.',
  },
  merge: '{title}',
  meta: '{rev} a partir de {base} · {files} alterados · {time}',
  ran: 'Executadas {count}',
  skipped: 'Puladas {count}',
  run: 'Executa',
  skip: 'Pulada',
  scope: 'Escopo: {scope}',
  showSkipped: 'Mostrar as puladas',
  hideSkipped: 'Ocultar as puladas',
  waveOnly: 'Só na verificação da onda: {checks}',
  outsideGate: 'Também devidas, em tarefas próprias: {checks}',
} as const satisfies Translation<Catalog['mergeChecks']>;
