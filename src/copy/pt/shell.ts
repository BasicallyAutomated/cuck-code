/** Portuguese: the `shell` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const shell = {
  skipToContent: 'Pular para o conteúdo principal',
  primaryNav: 'Principal',
  routes: {
    chat: 'Chat',
    lab: 'Laboratório',
    agents: 'Agentes',
    code: 'Código',
    integrations: 'Integrações',
    approvals: 'Aprovações',
    fleet: 'Máquinas',
    attention: 'Atenção',
    databases: 'Bancos de dados',
    shared: 'Chat compartilhado',
    // @gen:route-titles
    settings: 'Configurações',
    gallery: 'Galeria de componentes',
    link: 'Abrindo o link',
    share: 'Compartilhar em…',
  },
  pageTitle: '{page} – {appName}',
  governance: { title: 'Governança', missingTools: 'Ferramentas em falta' },
  accounts: { people: 'Pessoas', organization: 'Organização', password: 'Métodos de login' },
  navMore: {
    label: 'Mais',
    title: 'Mais destinos',
  },
  commands: {
    goTo: 'Ir para {page}',
  },
  textMenu: {
    label: 'Texto',
    cut: 'Recortar',
    copy: 'Copiar',
    paste: 'Colar',
    selectAll: 'Selecionar tudo',
  },
  sidebar: {
    toggle: 'Mostrar ou ocultar a barra lateral',
    open: 'Abrir a barra lateral',
  },
  account: {
    navLabel: 'Perfil',
    open: 'Perfil e configurações',
    openNamed: '{name}: perfil e configurações',
    settings: 'Configurações',
    fullscreen: 'Tela cheia',
    personal: 'Pessoal',
    organization: '{name}',
    hub: '{name} · AutoHUB',
    thisApp: 'Este {appName}',
    openNamedIn: '{name} em {account}: perfil e configurações',
  },
  back: 'Voltar',
  loadingPage: 'Carregando a página',
  notFound: {
    title: 'Página não encontrada',
    heading: 'Esta página não existe',
    description: 'O endereço pode estar digitado incorretamente ou a página pode ter sido movida.',
    action: 'Ir para {page}',
  },
  notShown: {
    machines: {
      heading: 'Agora você não tem nenhuma máquina',
      description: 'Um administrador decide quem usa cada máquina.',
    },
  },
  pageError: {
    title: 'Não foi possível mostrar esta página',
  },
  appError: {
    title: 'O {appName} encontrou um problema',
    description: 'Normalmente recarregar resolve.',
    reload: 'Recarregar',
  },
  collection: {
    loadMore: 'Carregar mais',
    end: 'Você chegou ao fim da lista.',
    loadMoreFailed: 'Não foi possível carregar mais itens',
  },
  boot: {
    noscript: 'O {appName} precisa de JavaScript para funcionar.',
    failed: 'O {appName} não pôde ser iniciado. Recarregue para tentar novamente.',
  },
  palette: {
    label: 'Paleta de comandos',
    placeholder: 'Pesquise ou vá para…',
    navLabel: 'Pesquisar',
    open: 'Pesquisa e comandos',
    groups: {
      goTo: 'Ir para',
      commands: 'Comandos',
      actions: 'Ações',
    },
    actions: {
      newChat: 'Novo chat',
      themeDark: 'Mudar para o tema escuro',
      themeLight: 'Mudar para o tema claro',
      settings: 'Abrir as configurações',
      shortcuts: 'Mostrar os atalhos de teclado',
    },
    keywords: {
      newChat: 'conversa iniciar escrever mensagem',
      theme: 'aparência escuro claro modo cor',
      settings: 'preferências opções conta perfil',
      shortcuts: 'teclas teclado atalhos ajuda',
    },
    sources: {
      conversations: 'Conversas',
      projects: 'Projetos',
      memories: 'Notas de memória',
      knowledgeBases: 'Bases de conhecimento',
    },
  },
  shortcuts: {
    title: 'Atalhos de teclado',
    description: 'Os atalhos funcionam em qualquer lugar do {appName}, a menos que você esteja digitando em um campo.',
    listLabel: 'Atalhos de teclado',
    or: 'ou',
    then: 'depois',
    names: {
      palette: 'Abrir a paleta de comandos',
      help: 'Mostrar os atalhos de teclado',
      zoomIn: 'Aumentar o zoom',
      zoomOut: 'Diminuir o zoom',
      zoomReset: 'Redefinir o zoom',
    },
  },
  notifications: {
    title: 'Notificações',
    navLabel: 'Atividade',
    open: 'Notificações',
    openRail: 'Atividade e notificações',
    listLabel: 'Notificações',
    regionLabel: 'Notificações',
    errorTitle: 'Não foi possível carregar suas notificações',
    empty: {
      title: 'Você está em dia',
      description: 'Novas menções, respostas e mensagens aparecerão aqui.',
    },
    markAllRead: 'Marcar tudo como lido',
    markFailed: 'Não foi possível marcar as notificações como lidas',
    arrived: 'Nova notificação: {title}',
    unreadCount: {
      one: '{count} notificação não lida',
      other: '{count} notificações não lidas',
    },
    settings: {
      title: 'Notificações do sistema',
      label: 'Mostrar notificações do sistema',
      description:
        'Neste dispositivo, mostra as novas notificações fora do {appName} enquanto ele está em segundo plano.',
      denied:
        'As notificações estão bloqueadas para o {appName}. Permita-as nas configurações do navegador ou do sistema e tente novamente.',
      unsupported: 'As notificações do sistema não estão disponíveis aqui.',
      requestFailed: 'As notificações não foram permitidas',
    },
  },
  update: {
    ready: 'Uma nova versão está pronta',
    reload: 'Recarregar',
  },
} as const satisfies Translation<Catalog['shell']>;
