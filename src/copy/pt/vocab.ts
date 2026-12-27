/** Portuguese: the `vocab` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const vocab = {
  module: {
    standard: 'Código',
  },
  agent: {
    standard: 'o agente',
  },
  subagents: {
    standard: 'subagentes',
  },
  chooseModel: {
    standard: 'Escolher um modelo',
  },
  startSession: {
    standard: 'Nova sessão',
  },
  watchMode: {
    standard: 'Visualização ao vivo',
  },
  permissionRequest: {
    standard: 'Solicitação de permissão',
  },
  killSwitch: {
    standard: 'Parar tudo',
  },
  bypassMode: {
    standard: 'Ignorar permissões',
  },
  reviewer: {
    standard: 'o revisor',
  },
  supervisor: {
    standard: 'o supervisor',
  },
  checkpoints: {
    standard: 'Pontos de verificação',
  },
  memory: {
    standard: 'Memória',
  },
  machines: {
    standard: 'Máquinas',
  },
} as const satisfies Translation<Catalog['vocab']>;
