/** Portuguese: the `reach` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const reach = {
  link: {
    copy: 'Copiar link',
    copied: 'Link copiado',
    copyFailed: 'Não foi possível copiar o link',
  },
  share: {
    label: 'Compartilhar em',
    regionLabel: 'O que você compartilhou',
    errorTitle: 'Não foi possível ler o que você compartilhou',
    empty: {
      title: 'Nada para compartilhar',
      description:
        'Compartilhe texto, um link ou arquivos com o {appName} a partir de outro app e escolha aqui para onde vão.',
    },
    groups: {
      new: 'Começar algo novo',
      conversations: 'Enviar para uma conversa',
    },
    noConversations: 'Nenhuma conversa recente',
    newChat: {
      title: 'Novo chat',
      description: 'Iniciar uma conversa com isso',
    },
    document: {
      title: 'Novo documento',
      description: 'Salvar o texto como documento',
    },
    files: {
      title: 'Salvar em Arquivos',
      description: 'Enviar os arquivos para seus Arquivos',
    },
    conversationDescription: 'Adicionar à sua resposta',
    failed: 'Não foi possível compartilhar lá. Tente novamente.',
    savedFiles: {
      one: '{count} arquivo salvo em Arquivos',
      other: '{count} arquivos salvos em Arquivos',
    },
  },
} as const satisfies Translation<Catalog['reach']>;
