/** Portuguese: the `settings` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const settings = {
  profile: {
    picture: 'Foto de {name}',
  },
  groups: {
    label: 'Grupos de configurações',
    general: { title: 'Geral', summary: 'Chat, notificações, ajuda e versão' },
    appearance: { title: 'Aparência e idioma', summary: 'Tema, zoom, acessibilidade e idioma' },
    ai: { title: 'Contas de IA e modelos', summary: 'Suas contas de IA, o Claude Code e o que a IA sabe' },
    machines: { title: 'Máquinas e workers', summary: 'Computadores que trabalham para este app e cópias pareadas' },
    connections: { title: 'Conexões', summary: 'Hub, Claude Code, servidores MCP e sua rede' },
    data: { title: 'Projetos e dados', summary: 'Memória e conversas importadas' },
    privacy: { title: 'Privacidade e segurança', summary: 'Histórico, aprovações e governança' },
    advanced: { title: 'Avançado', summary: 'Ferramentas que faltam e configurações de plugins' },
  },
  nav: {
    back: 'Todas as configurações',
    loading: 'Carregando {section}',
  },
  search: {
    label: 'Pesquisar configurações',
    placeholder: 'Pesquisar configurações',
    results: 'Configurações encontradas',
    path: '{group} › {section}',
    empty: 'Nenhuma configuração corresponde a “{query}”',
    terms: {
      version: 'Versão e build',
      themes: 'Temas da marca',
      myAccounts: {
        add: 'Adicionar uma conta de IA',
        billedTo: 'Cobrado de',
        pools: 'Quem paga o quê',
      },
      claudeAccounts: {
        keys: 'Chaves da Anthropic',
        signIn: 'Entrar em uma conta do Claude',
        projects: 'A conta com que cada projeto trabalha',
        rollover: 'Quando uma conta chega ao limite',
      },
      personalization: {
        aboutYou: 'O que a IA deve saber sobre você',
        respond: 'Como ela deve responder',
      },
      memory: {
        use: 'Usar a memória',
        review: 'Notas aguardando revisão',
      },
      approvals: {
        trust: 'Políticas de confiança',
        modes: 'Modos de permissão ao programar',
        routing: 'Quem aprova o quê',
        expiry: 'Quando as solicitações expiram',
        oneTap: 'Aprovar com um toque',
      },
      uploadLimits: {
        size: 'Maior arquivo para enviar',
        import: 'Limite de importação',
        quota: 'Cota de armazenamento',
      },
      mcpServers: {
        add: 'Adicionar um servidor MCP',
        allowlists: 'Ferramentas permitidas',
        credentials: 'Credenciais do servidor',
      },
      credentials: {
        keys: 'Chaves de API e tokens',
        logins: 'Logins e senhas',
        placeholders: 'Marcadores de credenciais',
      },
      governance: {
        safety: 'Verificações de segurança',
        costs: 'Custos por recurso',
        tiers: 'Relatório de níveis',
        policy: 'Política de IA',
        webSearch: 'Busca na web',
      },
      capabilityGaps: 'Ferramentas que a IA pediu',
      server: 'Conectar a um servidor',
      accounts: {
        addPerson: 'Adicionar uma pessoa',
        admins: 'Administradores',
        resetPassword: 'Definir a senha de alguém',
        members: 'Membros da organização',
        newOrganization: 'Nova organização',
        changePassword: 'Mudar sua senha',
        autohub: 'Login pelo AutoHUB',
      },
      folders: {
        folder: 'Pasta de cada projeto',
        test: 'Comando de testes',
      },
      network: 'Senha da página',
      swarm: {
        swarm: 'Enxame',
        pair: 'Parear outra instância',
      },
      appLink: {
        link: 'Vincular a um hub',
        unlink: 'Desvincular do hub',
      },
      mcpConnections: {
        clients: 'Clientes MCP que se conectam',
        writes: 'Proibir permissões de escrita',
      },
      import: 'Importar de outro app',
      help: {
        center: 'Central de ajuda',
        feedback: 'Enviar feedback',
      },
    },
  },
  memory: {
    summary: {
      one: '{notes} nota, {review} aguardando revisão',
      other: '{notes} notas, {review} aguardando revisão',
    },
    manage: 'Gerenciar a memória',
    pinnedCount: '{count} fixadas',
    reviewCount: '{count} aguardando',
    row: {
      more: 'Mais ações: {excerpt}',
      history: 'Histórico',
      pin: 'Fixar',
      unpin: 'Desafixar',
      edit: 'Editar',
      forget: 'Esquecer',
    },
  },
  appearance: {
    title: 'Visual',
    description: 'Os modos claro e escuro e o zoom são salvos apenas neste dispositivo.',
    theme: {
      label: 'Tema',
      description: 'Use o do sistema ou escolha sempre claro ou escuro.',
      system: 'Sistema',
      light: 'Claro',
      dark: 'Escuro',
    },
    zoom: {
      label: 'Zoom',
      description: 'Deixe tudo no app maior ou menor.',
      level: '{percent}%',
      browser: 'Use o zoom do navegador para ver tudo maior ou menor.',
      browserTouch: 'Use o gesto de pinça para ampliar ou altere o tamanho do texto nas configurações do navegador.',
      shortcuts: 'Atalhos de teclado',
      separator: '·',
    },
  },
  account: {
    label: 'Configurações da conta',
    notificationsLabel: 'Configurações de notificações',
    dataPrivacyLabel: 'Configurações de dados e privacidade',
    errorTitle: 'Não foi possível carregar suas configurações',
    saveFailed: 'Sua alteração não foi salva',
  },
  general: {
    title: 'Chat',
    sendOnEnter: {
      label: 'Enviar com Enter',
      description: 'Se desativado, Enter adiciona uma nova linha e o botão de enviar envia.',
    },
    showTimestamps: {
      label: 'Mostrar horários',
      description: 'Mostra o horário ao lado de cada mensagem.',
    },
    compactMessages: {
      label: 'Mensagens compactas',
      description: 'Usa menos espaço entre as mensagens.',
    },
  },
  region: {
    title: 'Fuso horário',
    timeZone: {
      label: 'Fuso horário',
      description:
        'O horário que os agentes, o Claude Code e os avisos do app usam. Começa como o deste dispositivo; uma mudança vale a partir da próxima resposta.',
      failed: 'Não foi possível salvar o fuso horário',
    },
  },
  notifications: {
    title: 'Notificações',
    desktop: {
      label: 'Notificações da área de trabalho',
      description: 'Receba um aviso quando uma resposta terminar enquanto o app estiver em segundo plano.',
    },
    sound: {
      label: 'Som de notificação',
      description: 'Toca um som a cada notificação.',
    },
  },
  dataPrivacy: {
    title: 'Dados e privacidade',
    saveHistory: {
      label: 'Salvar o histórico de chats',
      description: 'Mantém suas conversas para que você possa voltar a elas.',
    },
    shareUsageData: {
      label: 'Compartilhar dados de uso',
      description: 'Envia estatísticas de uso anônimas para ajudar a melhorar o {appName}.',
    },
  },
  about: {
    title: 'Sobre',
    name: '{appName}',
    version: 'Versão {version}',
    build: 'Build {build}',
    licences: {
      open: 'Licenças de código aberto',
      title: 'Licenças de código aberto',
      description:
        'O {appName} é feito com software de código aberto. Estes avisos listam cada pacote com sua licença e direitos autorais.',
      label: 'Avisos de licença',
      text: 'Avisos de software de terceiros',
      errorTitle: 'Não foi possível carregar os avisos de licença',
      empty: {
        title: 'Nenhum aviso para mostrar',
        description: 'Esta build veio sem os avisos de licença.',
      },
    },
  },
} as const satisfies Translation<Catalog['settings']>;
