/** Portuguese: the `integrations` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const integrations = {
  commands: {
    browse: 'Explorar integrações',
    browseKeywords: 'integrações apps conectar instalar diretório',
    plugins: 'Gerenciar plugins',
    pluginsKeywords: 'plugins extensões complementos',
  },
  data: '{value}',
  viewsLabel: 'Integrações',
  loadingView: 'Carregando…',
  none: {
    title: 'As integrações estão desativadas',
    description: 'Este app não oferece integrações nem plugins.',
  },
  views: {
    directory: 'Diretório',
    plugins: 'Plugins',
  },
  common: {
    actions: 'Ações de {name}',
    details: 'Abrir detalhes',
    install: 'Instalar',
    configure: 'Configurações',
    uninstall: 'Desinstalar',
    installed: 'Instalada',
    needsAttention: 'Requer atenção',
    kind: {
      service: 'Integração',
      plugin: 'Plugin',
    },
    saveFailed: 'Sua alteração não foi salva',
    installFailed: 'Não foi possível instalar',
    uninstallFailed: 'Não foi possível remover',
  },
  categories: {
    all: 'Todas as categorias',
    communication: 'Comunicação',
    productivity: 'Produtividade',
    developer: 'Ferramentas para desenvolvedores',
    files: 'Arquivos',
    sales: 'Vendas',
    analytics: 'Análise',
  },
  directory: {
    regionLabel: 'Diretório de integrações',
    listLabel: 'Integrações',
    errorTitle: 'Não foi possível carregar o diretório',
    filters: 'Filtrar integrações',
    search: 'Pesquisar integrações',
    searchPlaceholder: 'Pesquise por nome ou editor',
    category: 'Categoria',
    show: 'Mostrar',
    showAll: 'Todas',
    showInstalled: 'Instaladas',
    count: {
      one: '{count} integração',
      other: '{count} integrações',
    },
    empty: {
      title: 'Nenhuma integração corresponde',
      description: 'Tente outras palavras ou outra categoria.',
    },
  },
  sheet: {
    regionLabel: 'Detalhes da integração',
    errorTitle: 'Não foi possível carregar esta integração',
    about: 'Sobre',
    access: 'O que ela pode fazer',
    accessGranted: 'O que você permitiu',
    settings: 'Configurações',
    noSettings: 'Não tem configurações.',
    installedOn: 'Instalada',
  },
  consent: {
    notes: {
      remove: 'Você pode removê-la a qualquer momento em Integrações.',
      service: 'Atua pela API somente com estes escopos. Nunca vê sua senha.',
      plugin: 'É executado em um sandbox: não consegue ver sua senha, seus outros dados nem o resto do app.',
      unverified: 'Não verificamos este editor. Instale-a somente se confiar nele.',
    },
    allow: 'Permitir e instalar',
  },
  configure: {
    title: 'Configurações de {name}',
    submit: 'Salvar',
    required: 'Preencha {field}.',
  },
  uninstallConfirm: {
    title: 'Desinstalar {name}?',
    description: 'Perde o acesso imediatamente e suas configurações são excluídas.',
    confirm: 'Desinstalar',
  },
  installedToast: '{name} instalado',
  uninstalled: '{name} desinstalado',
  saved: '{name} salvo',
  plugins: {
    regionLabel: 'Plugins instalados',
    listLabel: 'Seus plugins',
    errorTitle: 'Não foi possível carregar seus plugins',
    intro:
      'Os plugins adicionam comandos, painéis e ações nas mensagens. Cada um é executado em um sandbox apenas com o acesso que lista.',
    empty: {
      title: 'Nenhum plugin instalado',
      description: 'Instale um pelo diretório.',
    },
    enabled: 'Ativado',
    enabledDescription: 'Desativado: seus comandos, painéis e ações desaparecem até você ativá-lo novamente.',
    version: 'Versão {version}',
    unavailable: 'Os plugins não podem ser executados nesta versão do app.',
    dev: {
      title: 'Modo de desenvolvimento',
      description:
        'Teste um plugin antes de publicá-lo: escolha seu manifesto (JSON) e seu pacote (JS). Ele é executado só aqui, até você recarregar.',
      choose: 'Manifesto e pacote',
      loaded: '{name} carregado no modo de desenvolvimento',
      remove: 'Descarregar',
      badge: 'Dev',
      missing: 'Escolha um manifest.json e um arquivo .js de pacote.',
      tooBig: 'O pacote tem mais de 200 KB.',
      invalid: {
        one: 'O manifesto tem {count} problema',
        other: 'O manifesto tem {count} problemas',
      },
    },
  },
} as const satisfies Translation<Catalog['integrations']>;
