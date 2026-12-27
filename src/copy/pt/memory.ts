/** Portuguese: the `memory` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const memory = {
  notes: {
    errorTitle: 'Não foi possível carregar as notas',
    filters: 'Filtrar notas',
    search: 'Pesquisar',
    searchPlaceholder: 'Pesquisar nas notas',
    kind: 'Tipo',
    anyKind: 'Qualquer tipo',
    anchor: 'Vale para',
    anyAnchor: 'Qualquer lugar',
    actions: 'Ações da nota',
    updated: 'Atualizada',
    actionFailed: 'Essa alteração não foi salva',
    confidence: '{percent}% de certeza',
    edit: 'Editar a nota: {excerpt}',
    forget: 'Esquecer a nota: {excerpt}',
    publish: 'Publicar a nota: {excerpt}',
    reject: 'Rejeitar a nota: {excerpt}',
    pin: 'Fixar a nota (ter sempre em mente): {excerpt}',
    unpin: 'Desafixar a nota: {excerpt}',
    pinned: 'Fixada',
    pinsOver: {
      title: 'Algumas notas fixadas não cabem',
      description:
        '{over} das suas {pinned} notas fixadas passam do espaço que cada turno reserva para elas, então não ficam em mente até você desafixar ou encurtar outras. As mais antigas vêm primeiro.',
    },
    profile: {
      title: 'O que o assistente sabe sobre esta máquina',
      none: 'Nada escrito ainda. As notas salvas sobre esta máquina são resumidas aqui.',
    },
    history: 'Histórico da nota: {excerpt}',
    historyTitle: 'Histórico desta nota',
    noHistory: {
      title: 'Nenhuma alteração ainda',
      description: 'Edições, correções e mesclagens desta nota aparecem aqui.',
    },
    tabs: { notes: 'Notas', pinned: 'Fixadas', review: 'Aguardando revisão', history: 'Substituídas' },
    region: {
      mine: 'Minhas memórias',
      project: 'Memórias do projeto',
      machine: 'Memórias da máquina',
      all: 'Todas as memórias',
    },
    list: {
      notes: 'Notas',
      pinned: 'Notas fixadas',
      review: 'Notas aguardando revisão',
      history: 'Notas substituídas',
    },
    empty: {
      pinned: {
        title: 'Nada fixado',
        description:
          'Fixe uma nota para o assistente tê-la em mente em toda conversa e sessão, sem esperar que o assunto surja.',
      },
      notes: {
        title: 'Nenhuma nota ainda',
        description:
          'Enquanto você trabalha, fatos, preferências e procedimentos úteis ficam guardados aqui. Você pode editar ou esquecer qualquer um deles.',
      },
      review: {
        title: 'Nada aguardando',
        description: 'Notas sobre as quais o assistente não tem certeza esperam aqui que você as publique ou rejeite.',
      },
      history: {
        title: 'Nada substituído',
        description: 'Quando uma nota é corrigida, a antiga é mantida aqui.',
      },
    },
    kinds: { fact: 'Fato', preference: 'Preferência', procedure: 'Procedimento', tool: 'Ferramenta' },
    anchors: { person: 'Pessoa', project: 'Projeto', organization: 'App inteiro', machine: 'Máquina' },
    sources: {
      person: 'Dito por uma pessoa',
      'tool-result': 'De um resultado de ferramenta',
      file: 'De um arquivo',
      'web-page': 'De uma página da web',
      model: 'Resumido pelo assistente',
    },
    changes: {
      create: 'Criada',
      edit: 'Editada',
      recategorize: 'Movida',
      supersede: 'Substituída por uma nota mais recente',
      merge: 'Mesclada com uma duplicata',
      publish: 'Publicada',
      forget: 'Esquecida',
      pin: 'Fixada',
      unpin: 'Desafixada',
    },
    actors: { person: 'Uma pessoa', ai: 'O assistente', system: 'O sistema' },
    add: 'Adicionar uma nota',
    done: {
      create: 'Nota adicionada',
      edit: 'Nota salva',
      forget: 'Nota esquecida',
      publish: 'Nota publicada',
      reject: 'Nota rejeitada',
      pin: 'Nota fixada',
      unpin: 'Nota desafixada',
    },
  },
  settings: { title: 'Memória da IA' },
  forgetConfirm: {
    title: 'Esquecer isto?',
    description: 'Não será usado de novo. Isso não pode ser desfeito.',
    confirm: 'Esquecer',
  },
  dialog: {
    addTitle: 'Adicionar uma nota',
    add: 'Adicionar',
    title: 'Editar a nota',
    textLabel: 'O que lembrar',
    textRequired: 'Escreva o que lembrar',
    save: 'Salvar',
  },
} as const satisfies Translation<Catalog['memory']>;
