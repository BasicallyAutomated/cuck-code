/** Portuguese: the `attention` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const attention = {
  regionLabel: 'Caixa de atenção',
  briefRegionLabel: 'Resumo da manhã',
  errorTitle: 'Não foi possível ler a caixa',
  views: {
    label: 'Mostrar',
    inbox: 'Caixa',
    brief: 'Resumo da manhã',
  },
  inbox: {
    listLabel: 'O que espera por você',
    summary: {
      one: '{count} coisa espera por você',
      other: '{count} coisas esperam por você',
      unread: { one: '{count} não lida', other: '{count} não lidas' },
    },
    markAllRead: 'Marcar tudo como lido',
    open: 'Abrir',
    dismiss: 'Dispensar',
    answer: 'Responder às perguntas',
    hideAnswers: 'Ocultar as perguntas',
    urgent: 'Urgente',
    unread: 'Não lida',
    empty: {
      title: 'Nada espera por você',
      description: 'Aprovações, perguntas dos agentes e trabalho concluído ou com falha aparecem aqui.',
    },
  },
  kinds: {
    permission: 'Aprovação',
    question_batch: 'Perguntas',
    review: 'Concluído',
    parked: 'Em espera',
    supervisor: 'Precisa de atenção',
    spend_tripwire: 'Gasto pausado',
    canary: 'Possível vazamento',
  },
  batch: {
    heading: 'Perguntas do agente',
    errorTitle: 'Não foi possível ler as perguntas',
    assumed: 'Suposição',
    blocking: 'O agente espera esta resposta',
    optionsLabel: 'Escolha uma resposta',
    textLabel: 'Ou escreva a sua própria resposta',
    submit: 'Enviar resposta',
    answered: 'Respondida',
    dismissed: 'Ignorada',
    keptAssumption: 'Sua resposta coincide com a suposição: não há nada a refazer.',
    overturned: 'Tarefa de acompanhamento criada: {title}',
    open: { one: '{count} pergunta aberta', other: '{count} perguntas abertas' },
  },
  brief: {
    errorTitle: 'Não foi possível ler o resumo',
    heading: 'Resumo de {day}',
    window: 'De {from} a {to}',
    empty: {
      title: 'Ainda não há resumo',
      description: 'Seu primeiro resumo é feito no seu horário da manhã, depois que você usar uma sessão de código.',
    },
    quiet: {
      title: 'Uma noite tranquila',
      description: 'Nada terminou, nada falhou, nada espera por você e nada foi gasto.',
    },
    finished: 'Concluído',
    failed: 'Com falha',
    waiting: 'Esperando por você',
    none: 'Nenhum',
    cost: {
      title: 'Quanto custou',
      line: '{usd} em {calls} chamadas ao modelo',
      unpriced: {
        one: '{count} chamada não tinha preço e não está no total',
        other: '{count} chamadas não tinham preço e não estão no total',
      },
    },
    settings: {
      title: 'Ajustes do resumo',
      enabled: 'Faça um resumo para mim toda manhã',
      hour: 'Hora da manhã (0 a 23)',
      timeZone: 'Fuso horário',
      timeZoneDescription: 'Um nome como America/Chicago.',
      save: 'Salvar ajustes',
    },
  },
  errors: {
    read: 'Não foi possível marcar como lido',
    dismiss: 'Não foi possível dispensar',
    answer: 'Não foi possível enviar sua resposta',
    preferences: 'Não foi possível salvar os ajustes',
  },
  notifications: {
    item: 'Coisas que esperam por você',
    brief: 'Resumo da manhã',
  },
} as const satisfies Translation<Catalog['attention']>;
