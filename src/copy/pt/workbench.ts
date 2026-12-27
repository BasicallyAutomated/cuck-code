/** Portuguese: the `workbench` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const workbench = {
  groups: {
    build: 'Criar',
    knowledge: 'Conhecimento',
    models: 'Modelos',
    evaluate: 'Avaliar e treinar',
    orchestrate: 'Orquestrar',
    observe: 'Observar',
    govern: 'Governar',
    developer: 'Desenvolvimento',
  },
  loading: 'Carregando esta seção',
  elsewhere: {
    title: 'Configure sua IA',
    description:
      'Seus assistentes, prompts, conhecimento e o restante da sua configuração de IA. Cada um abre onde está.',
    label: 'Onde fica sua configuração de IA',
    inLab: 'No Laboratório',
    inSettings: 'Em Configurações',
    inAdmin: 'No console de administração',
    inTab: 'Em sua própria aba',
  },
} as const satisfies Translation<Catalog['workbench']>;
