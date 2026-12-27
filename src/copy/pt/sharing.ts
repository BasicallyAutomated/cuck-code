/** Portuguese: the `sharing` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const sharing = {
  action: 'Compartilhar',
  title: 'Compartilhar “{title}”',
  description: 'Quem tiver o link verá a conversa como está agora; as mensagens posteriores continuam privadas.',
  access: {
    label: 'O que quem tem o link pode fazer',
    view: 'Ver',
    viewHint: 'Ler a conversa como está agora.',
    continue: 'Ver e continuar',
    continueHint: 'Também continuá-la como cópia própria.',
  },
  visibility: {
    label: 'Quem pode abrir o link',
    org: 'Pessoas de {org}',
    orgPlain: 'Pessoas com acesso a este app',
    anyone: 'Qualquer pessoa com o link',
    anyoneOff: 'Este app só permite compartilhar dentro dele.',
  },
  meta: {
    snapshot: 'Instantâneo de {date}',
    views: {
      one: '{count} visualização',
      other: '{count} visualizações',
    },
  },
  shared: 'Link criado e copiado',
  updated: 'Link atualizado',
  revoked: 'O compartilhamento foi interrompido. O link não funciona mais.',
  failed: 'Não foi possível alterar o compartilhamento',
} as const satisfies Translation<Catalog['sharing']>;
