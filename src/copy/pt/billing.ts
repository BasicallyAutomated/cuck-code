/** Portuguese: the `billing` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const billing = {
  meters: {
    messages: 'Mensagens',
    tokens: 'Tokens',
    storage: 'Armazenamento',
    seats: 'Assentos',
  },
  entitlements: {
    attachments: 'Arquivos no chat',
    advancedModels: 'Modelos avançados',
    sharedWorkspaces: 'Espaços de trabalho compartilhados',
    prioritySupport: 'Suporte prioritário',
  },
  plans: {
    title: 'Planos',
    description: 'Escolha o plano que mais combina com você. Você pode mudá-lo a qualquer momento.',
    label: 'Planos',
    loading: 'planos',
    errorTitle: 'Não foi possível carregar os planos',
    empty: {
      title: 'Não há planos para escolher',
      description: 'Os planos não estão disponíveis agora. Tente mais tarde.',
    },
    reason: {
      meter: 'Você atingiu um limite do seu plano: {meter}. Um plano maior o amplia.',
      entitlement: '{feature} vem com um plano maior.',
    },
    action: {
      current: 'Plano atual',
      upgrade: 'Fazer upgrade para {plan}',
      downgrade: 'Mudar para {plan}',
    },
    confirmDowngrade: {
      title: 'Mudar para {plan}?',
      description:
        'Seus limites passam a ser os do {plan}. O que exceder continua, mas você não poderá adicionar mais.',
      confirm: 'Mudar de plano',
    },
    done: {
      changed: 'Agora você está no {plan}',
      scheduled: 'Seu plano muda para {plan} em {date}',
      checkout: 'Conclua o pagamento no seu navegador',
      checkoutDescription: 'Seu plano muda assim que o pagamento for concluído.',
      returned: 'Pagamento recebido. Seu plano foi atualizado.',
      cancelled: 'Pagamento cancelado. Seu plano não foi alterado.',
    },
    failed: 'Não foi possível mudar o plano',
  },
  settings: {
    plan: {
      title: 'Plano e uso',
      description: 'Seu plano e quanto você usou neste período.',
      loading: 'seu plano',
      errorTitle: 'Não foi possível carregar seu plano',
      change: 'Mudar de plano',
      renews: 'Renova em {date}',
      changes: 'Muda para {plan} em {date}',
      usage: 'Uso',
      resets: 'Redefine em {date}',
    },
    billing: {
      title: 'Cobrança',
      description:
        'A forma de pagamento e as faturas. Os pagamentos são processados pelo nosso provedor de pagamentos.',
      manage: 'Atualizar',
      add: 'Adicionar uma forma de pagamento',
      invoices: 'Faturas',
      invoicesLoading: 'faturas',
      invoicesError: 'Não foi possível carregar as faturas',
      more: 'Mostrar faturas anteriores',
      portalFailed: 'Não foi possível abrir o portal de cobrança',
    },
  },
  limit: {
    warning: {
      title: '{meter}: quase no limite do seu plano',
      description:
        '{usage} usado neste período. Quando acabar, você não poderá adicionar mais até que seja redefinido ou você faça upgrade.',
    },
    reached: {
      title: '{meter}: você atingiu o limite do seu plano',
      description: '{usage} usado. Faça upgrade do plano para continuar agora.',
      resets: '{usage} usado. Faça upgrade do plano para continuar agora ou aguarde até {date}.',
    },
    upgrade: 'Fazer upgrade',
    usage: '{meter} usado',
  },
  gate: {
    locked: '{feature} · Fazer upgrade',
  },
} as const satisfies Translation<Catalog['billing']>;
