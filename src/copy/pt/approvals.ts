/** Portuguese: the `approvals` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const approvals = {
  inbox: {
    label: 'Aprovações',
    open: 'Abrir as aprovações',
  },
  settings: {
    title: 'Aprovações',
    regionLabel: 'Configurações de aprovações',
    errorTitle: 'Não foi possível carregar as configurações de aprovações',
    policies: {
      title: 'Políticas de confiança',
      description:
        'Quanto cada modelo, agente ou ferramenta pode fazer sem perguntar. Suas próprias políticas prevalecem sobre as padrão do app.',
      org: 'Padrão do app: {name}',
      user: 'Sua: {name}',
      everyone: 'Todos',
      saved: 'Política de confiança salva',
      failed: 'Não foi possível salvar a política de confiança',
      save: 'Salvar',
      reset: 'Desfazer alterações',
      readOnly: 'Somente o dono do app pode alterar estas políticas.',
    },
    modes: {
      title: 'Modos de permissões de programação',
      description: 'O modo de permissões de uma sessão de programação também é um nível de confiança:',
      row: '{mode}: {level}',
    },
    routing: {
      title: 'Roteamento',
      description: 'Quem decide quando você não pode e o que acontece quando ninguém responde.',
      saved: 'Roteamento salvo',
      failed: 'Não foi possível salvar o roteamento',
    },
  },
  notifications: {
    request: 'Pedidos de aprovação',
  },
  regionLabel: 'Pedidos de aprovação',
  errorTitle: 'Não foi possível carregar as aprovações',
  empty: {
    title: 'Nada espera por você',
    description: 'Quando um agente, uma automação ou um plugin pergunta antes de agir, o pedido aparece aqui.',
  },
  emptyHistory: {
    title: 'Ainda não há decisões',
    description: 'Aqui aparecem os pedidos que você ou sua equipe aprovaram, rejeitaram ou deixaram expirar.',
  },
  noMatch: {
    title: 'Nenhum pedido corresponde a estes filtros',
    clear: 'Limpar filtros',
  },
  summary: {
    pending: {
      one: '{count} aguardando',
      other: '{count} aguardando',
    },
    mine: {
      one: '{count} atribuído a você',
      other: '{count} atribuídos a você',
    },
    high: {
      one: '{count} de alto risco',
      other: '{count} de alto risco',
    },
  },
  view: {
    label: 'Mostrar',
    pending: 'Aguardando',
    history: 'Histórico',
  },
  filters: {
    button: 'Filtrar',
    buttonCount: 'Filtrar · {count}',
    label: 'Filtros',
    any: 'Qualquer',
    value: '{value}',
    source: 'Origem',
    requester: 'Agente ou modelo',
    tool: 'Ferramenta',
    risk: 'Risco',
    age: 'Antiguidade',
    ages: {
      any: 'Qualquer momento',
      hour: 'Última hora',
      day: 'Últimas 24 horas',
      week: 'Últimos 7 dias',
    },
    assignee: 'Atribuído a',
    assignees: {
      me: 'Eu',
      anyone: 'Qualquer um',
    },
    group: 'Agrupar por execução',
    clear: 'Limpar filtros',
  },
  list: {
    label: 'Pedidos',
    noRun: 'Não faz parte de uma execução',
    run: 'Execução: {title}',
  },
  detail: {
    label: 'Pedido',
    choose: 'Escolha um pedido para lê-lo aqui. Teclas: J e K navegam, A aprova, R rejeita.',
    position: 'Pedido {index} de {total}',
    previous: 'Pedido anterior',
    next: 'Próximo pedido',
    back: 'Todos os pedidos',
    chat: 'Abrir a conversa',
    missing: 'Este pedido não está mais na lista.',
  },
  bulk: {
    approved: {
      one: '{count} pedido aprovado',
      other: '{count} pedidos aprovados',
    },
    rejected: {
      one: '{count} pedido rejeitado',
      other: '{count} pedidos rejeitados',
    },
    refused: {
      one: 'Não foi possível decidir {count} pedido',
      other: 'Não foi possível decidir {count} pedidos',
    },
    failed: 'Não foi possível enviar as decisões',
  },
  shortcuts: {
    next: 'Próximo pedido',
    previous: 'Pedido anterior',
    approve: 'Aprovar o pedido',
    reject: 'Rejeitar o pedido',
    edit: 'Editar antes de aprovar',
    comment: 'Escrever um comentário',
    select: 'Selecionar o pedido',
  },
} as const satisfies Translation<Catalog['approvals']>;
