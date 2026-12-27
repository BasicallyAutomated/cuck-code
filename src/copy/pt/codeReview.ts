/** Portuguese: the `codeReview` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const codeReview = {
  title: 'Achados do revisor',
  intro:
    'Um segundo modelo leu apenas a tarefa e o diff, nunca a conversa do agente, e cada achado teve de resistir a uma tentativa de refutá-lo. Confirme o que é real e descarte o que não é: os descartes baixam a precisão dele aqui e, abaixo de {floor}%, ele só devolve os achados mais graves.',
  regionLabel: 'O que o revisor encontrou neste projeto',
  errorTitle: 'Não foi possível carregar os achados do revisor',
  loading: 'Carregando os achados…',
  empty: {
    title: 'Nada revisado ainda',
    description:
      'O revisor roda no fim de um turno que alterou arquivos, enquanto o interruptor dele estiver ligado neste projeto. Os achados aparecem aqui.',
  },
  precision: {
    known: 'Precisão aqui: {percent}% dos últimos {decided} decididos',
    unknown: 'Precisão ainda desconhecida: {decided} de {min} achados decididos',
    threshold: {
      low: 'Devolve achados de qualquer gravidade.',
      medium: 'A precisão dele está abaixo do mínimo: só devolve achados de gravidade média e alta.',
      high: 'A precisão dele está baixa: só devolve achados de gravidade alta.',
    },
  },
  show: {
    label: 'Mostrar',
    open: 'Para você',
    all: 'Todos',
  },
  noneOpen: 'Nada aguarda a sua decisão.',
  where: '{path}:{line}',
  severity: {
    high: 'Alta',
    medium: 'Média',
    low: 'Baixa',
  },
  fate: {
    returned: 'Devolvido',
    repeated: 'Ainda lá',
    refuted: 'Refutado',
    unanchored: 'Fora da alteração',
    belowThreshold: 'Abaixo do limiar',
    capped: 'Não verificado (acima do limite)',
  },
  decision: {
    confirmed: 'Confirmado',
    dismissed: 'Descartado',
  },
  reason: 'Por quê: {reason}',
  model: 'Revisado por {model}',
  coderNote: 'O agente disse: {note}',
  lastRun: {
    truncated:
      'A última revisão leu só parte da alteração: o diff foi cortado para caber, então o resultado é parcial.',
    noDiff: 'A última revisão não teve diff para ler: o turno alterou arquivos, mas nada difere de onde começou.',
  },
  confirm: 'Confirmar',
  dismiss: 'Descartar',
  confirmLabel: 'Confirmar o achado em {where}',
  dismissLabel: 'Descartar o achado em {where}',
  decided: 'Decisão salva',
  decideFailed: 'A decisão não foi salva',
} as const satisfies Translation<Catalog['codeReview']>;
