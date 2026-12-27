/** Portuguese: the `shared` module of the English catalog. */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const shared = {
  regionLabel: 'Mensagens compartilhadas',
  errorTitle: 'Não foi possível abrir este chat compartilhado',
  title: '{title}',
  empty: {
    title: 'Abra um link compartilhado',
    description: 'Um chat compartilhado abre aqui a partir do link dele.',
  },
  gone: {
    title: 'Este link não funciona',
    description: 'Ele nunca foi criado, ou o dono parou de compartilhar o chat. Peça um link novo.',
  },
  forbidden: {
    title: 'Você não pode abrir este link',
    description: 'O dono compartilhou apenas com a organização dele.',
  },
  noMessages: {
    title: 'Sem mensagens',
    description: 'O chat estava vazio quando foi compartilhado.',
  },
  byline: 'Compartilhado por {name} · em {date}',
  viewOnly: 'Somente leitura: mensagens posteriores não aparecem e nada aqui pode ser alterado.',
  messagesLabel: 'Mensagens de {title}',
  you: 'Pessoa',
  assistant: '{appName}',
} as const satisfies Translation<Catalog['shared']>;
