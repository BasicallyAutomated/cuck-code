/** Portuguese: the `help` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const help = {
  panel: {
    title: 'Ajuda',
    label: 'Central de ajuda',
    back: 'Central de ajuda',
    aboutPage: 'Sobre esta página',
    topics: 'Explorar tópicos',
    topicArticles: 'Artigos em {topic}',
    loading: 'Carregando a ajuda',
    errorTitle: 'Não foi possível carregar a ajuda',
    empty: 'Ainda não há artigos de ajuda.',
    emptyDescription: 'Os artigos que sua equipe escrever aparecerão aqui.',
    more: 'Mais ajuda',
  },
  article: {
    notFound: 'Este artigo não está disponível',
    notFoundDescription: 'Ele pode ter sido movido. Pesquise na central de ajuda ou explore os tópicos.',
    errorTitle: 'Não foi possível carregar este artigo',
    stillStuck: 'Ainda travado? Conte o que aconteceu e vamos dar uma olhada.',
  },
  actions: {
    helpCenter: 'Central de ajuda',
    whatsNew: 'Novidades',
    feedback: 'Enviar feedback',
    support: 'Falar com o suporte',
    shortcuts: 'Atalhos de teclado',
  },
  headerButton: {
    label: 'Ajuda',
    labelFor: 'Ajuda sobre {page}',
    unread: 'Há novidades que você não viu',
  },
  categories: {
    basics: {
      title: 'Primeiros passos',
      description: 'Oriente-se e deixe tudo pronto.',
    },
    chat: {
      title: 'Chat',
      description: 'Conversas, arquivos nelas e respostas.',
    },
    work: {
      title: 'Arquivos e documentos',
      description: 'Enviar, organizar e escrever.',
    },
    personalize: {
      title: 'Aparência e acessibilidade',
      description: 'Temas, tamanho do texto, movimento e contraste.',
    },
    account: {
      title: 'Conta e privacidade',
      description: 'Entrar, seus dados e quem vê o quê.',
    },
    other: {
      title: 'Mais',
      description: 'Todo o resto.',
    },
  },
  feedback: {
    title: 'Enviar feedback',
    description: 'Conte o que funciona, o que não funciona e o que você gostaria em seguida.',
    supportTitle: 'Falar com o suporte',
    supportDescription: 'Conte o que você precisa e como podemos ajudar. Lemos todas as mensagens.',
    categories: {
      bug: {
        label: 'Algo está quebrado',
        description: 'Um erro, uma falha ou algo que não funciona.',
      },
      idea: {
        label: 'Uma ideia',
        description: 'Algo que melhoraria o {appName} para você.',
      },
      praise: {
        label: 'Algo de que gosto',
        description: 'O que funciona bem, para que continue assim.',
      },
      other: {
        label: 'Outra coisa',
        description: 'Uma pergunta ou algo que não se encaixa no acima.',
      },
    },
    diagnostics: {
      label: 'Diagnóstico',
      appVersion: 'Versão do app',
      platform: 'Plataforma',
      os: 'Sistema',
      locale: 'Idioma',
      route: 'Página',
      noRoute: 'Nenhuma',
    },
    screenshot: {
      label: 'Capturas de tela',
      description: 'Opcional. Até {count} imagens do que você vê.',
      add: 'Adicionar uma captura de tela',
      uploading: 'Enviando',
      remove: 'Remover {name}',
      uploaded: '{name} adicionado',
      failed: 'Não foi possível adicionar {name}',
      waiting: 'Aguarde as capturas terminarem de ser enviadas.',
    },
    cancel: 'Cancelar',
    sent: 'Obrigado. Seu feedback foi enviado.',
    failed: 'Seu feedback não foi enviado',
  },
  whatsNew: {
    title: 'Novidades',
    label: 'Notas da versão',
    errorTitle: 'Não foi possível carregar as notas da versão',
    picture: 'Novidades da {version}',
  },
  settings: {
    title: 'Ajuda e feedback',
    helpCenter: 'Respostas às perguntas comuns, com pesquisa, para cada parte do {appName}.',
    whatsNew: 'Notas de versão de cada versão.',
    whatsNewUnread: 'Notas de versão de cada versão. Há notas que você não leu.',
    feedback: 'Relate um problema ou compartilhe uma ideia.',
    support: 'Receba ajuda de uma pessoa.',
  },
  palette: {
    helpCenter: 'Abrir a ajuda',
    whatsNew: 'Mostrar as novidades',
    feedback: 'Enviar feedback',
    keywords: {
      helpCenter: 'ajuda suporte perguntas frequentes pergunta como docs documentação',
      whatsNew: 'novidades notas da versão registro de alterações atualizações versão',
      feedback: 'feedback erro relatório problema ideia sugestão suporte',
    },
  },
} as const satisfies Translation<Catalog['help']>;
