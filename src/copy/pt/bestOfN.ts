/** Portuguese: the `bestOfN` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const bestOfN = {
  runs: 'Tentativas em tarefas difíceis',
  empty: {
    title: 'Ainda não há tentativas',
    description:
      'Uma tarefa marcada como difícil, ou que falhou uma vez, pode ser feita por dois ou três agentes ao mesmo tempo; as tentativas aparecem aqui.',
  },
  errorTitle: 'Não foi possível carregar as tentativas',
  pickFailed: 'Não foi possível escolher a tentativa',
  label: 'Tentativas',
  regionLabel: 'Tentativas em {task}',
  reason: { hard: 'Marcada como difícil', failed_attempt: 'Após uma tentativa falhada' },
  summary: '{count} tentativas · {spent} de {cap}',
  attemptLabel: 'Tentativa {name}',
  branch: 'Ramo {branch}',
  model: 'Modelo {model}',
  defaultModel: 'O modelo do projeto',
  spent: 'Gasto {amount}',
  status: {
    working: 'A trabalhar',
    verifying: 'Em verificação',
    passed: 'Aprovada',
    failed: 'Falhada',
    picked: 'Escolhida',
    not_picked: 'Não escolhida',
    stopped: 'Parada',
    capped: 'Parada pelo orçamento',
  },
  verdict: {
    pending: 'Ainda não verificada',
    passed: 'O verificador concorda',
    failed: 'O verificador não concorda',
  },
  recommended: 'Recomendada',
  pick: 'Escolher esta tentativa',
  pickLabel: 'Escolher {name}',
  onlyVerified: 'Só se pode escolher uma tentativa com que o verificador concorde.',
  cleanup: 'Os outros ramos ficam guardados até {time} e depois são removidos.',
  runStatus: {
    running: 'As tentativas estão a trabalhar',
    awaiting_pick: 'À espera de uma escolha',
    picked: 'Uma tentativa escolhida',
    closed: 'Concluída',
  },
} as const satisfies Translation<Catalog['bestOfN']>;
