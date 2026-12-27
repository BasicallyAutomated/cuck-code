/** Portuguese: the `platform` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const platform = {
  language: {
    title: 'Idioma',
    description: 'O idioma do app e como as datas e os números são escritos.',
    label: 'Idioma',
    note: 'O app é recarregado no idioma que você escolher.',
    system: 'Padrão do sistema',
    names: {
      en: 'English',
      de: 'Deutsch',
      ar: 'العربية',
      es: 'Español',
      pt: 'Português',
    },
  },
  tours: {
    label: 'Tour de boas-vindas',
    shell: {
      nav: {
        title: 'Suas abas',
        body: 'Tudo no {appName} está a uma aba de distância. Escolha uma aba para ir até ela.',
      },
      search: {
        title: 'Encontre qualquer coisa',
        body: 'Pesquise conversas e vá para qualquer página ou comando a partir daqui.',
      },
      notifications: {
        title: 'Fique por dentro',
        body: 'Menções, respostas e novidades ficam reunidas aqui.',
      },
      account: {
        title: 'Sua conta',
        body: 'Seu perfil, suas configurações e seu plano ficam atrás da sua foto.',
      },
    },
  },
  dev: {
    flags: {
      title: 'Flags de funcionalidades',
      description: 'Flags remotas como o servidor as respondeu. As alterações manuais valem apenas neste dispositivo.',
      label: 'Flags de funcionalidades',
    },
    analytics: {
      title: 'Análise de uso',
      description: 'Os eventos só são registrados após o consentimento. Eventos recentes neste dispositivo:',
      consent: 'Consentimento de análise de uso',
      consentDescription: 'O que um aviso de consentimento define. Desativado, nada é registrado.',
      empty: 'Ainda não há eventos',
      emptyDescription: 'Dê o consentimento e use o app: os eventos aparecerão aqui.',
      label: 'Eventos recentes',
      event: 'Evento',
      props: 'Propriedades',
    },
    tours: {
      title: 'Tours',
      description: 'Cada tour aparece uma única vez por usuário. Redefina-os para vê-los novamente na próxima página.',
      reset: 'Redefinir tours',
      done: 'Tours redefinidos',
    },
  },
  scopes: {
    profileRead: {
      title: 'Ver seu nome e sua foto',
      description: 'Seu perfil, não seu e-mail nem sua senha.',
    },
    conversationsRead: {
      title: 'Ver suas conversas',
      description: 'Seus títulos e quem participa, incluindo as compartilhadas.',
    },
    conversationsWrite: {
      title: 'Criar e alterar conversas',
      description: 'Iniciá-las, renomeá-las e arquivá-las.',
    },
    messagesRead: {
      title: 'Ler suas mensagens',
      description: 'Tudo o que você e o assistente escreveram.',
    },
    messagesWrite: {
      title: 'Enviar mensagens em seu nome',
      description: 'As mensagens aparecem com o seu nome.',
    },
    filesRead: {
      title: 'Ver seus arquivos',
      description: 'Baixar qualquer arquivo que você possa abrir.',
    },
    filesWrite: {
      title: 'Adicionar e alterar arquivos',
      description: 'Enviar, renomear e mover arquivos.',
    },
    documentsRead: {
      title: 'Ler seus documentos',
      description: 'Seu texto e suas versões.',
    },
    documentsWrite: {
      title: 'Editar seus documentos',
      description: 'Criá-los, alterá-los e excluí-los.',
    },
    appsRead: {
      title: 'Ver seus apps',
      description: 'Seu conteúdo e seus dados.',
    },
    appsWrite: {
      title: 'Alterar seus apps',
      description: 'Editá-los, publicá-los e excluí-los.',
    },
    webhooksManage: {
      title: 'Gerenciar webhooks',
      description: 'Enviar seus eventos a outros serviços.',
    },
  },
  code: '{code}',
  scopeCode: '{scope}',
  pluginGroups: {
    permissions: 'Pode',
    adds: 'Adiciona',
    events: 'Escuta',
  },
  scopeAccess: {
    read: 'Pode ver',
    write: 'Pode fazer',
  },
  scopeResources: {
    profile: 'Perfil',
    conversations: 'Conversas',
    messages: 'Mensagens',
    files: 'Arquivos',
    documents: 'Documentos',
    apps: 'Apps',
    webhooks: 'Webhooks',
  },
  permissions: {
    storage: {
      title: 'Guardar suas próprias notas',
      description: 'Pequenas configurações e textos que guarda para você.',
    },
    notify: {
      title: 'Mostrar avisos curtos',
      description: 'Uma mensagem no canto da tela.',
    },
    messagesRead: {
      title: 'Ler as mensagens em que você o executa',
      description: 'Apenas a mensagem que você escolher e as novas mensagens se ele pedir eventos de mensagens.',
    },
    conversationsRead: {
      title: 'Ver o título da conversa aberta',
      description: 'Não as mensagens dela.',
    },
    composerWrite: {
      title: 'Escrever na sua caixa de mensagem',
      description: 'Pode adicionar texto; só você pode enviá-lo.',
    },
  },
  extensionPoints: {
    commands: 'Comandos na paleta de comandos',
    panels: 'Painéis laterais',
    messageActions: 'Ações nas mensagens',
    settingsSections: 'Configurações',
    tools: 'Ferramentas que o assistente pode usar',
  },
  events: {
    groups: {
      messages: 'Mensagens',
      conversations: 'Conversas',
      tasks: 'Tarefas',
      files: 'Arquivos',
      apps: 'Apps',
      integrations: 'Integrações',
    },
    types: {
      messageCreated: {
        title: 'Mensagem criada',
        description: 'Alguém, ou o assistente, escreveu uma mensagem.',
      },
      messageUpdated: {
        title: 'Mensagem editada',
        description: 'O texto de uma mensagem mudou.',
      },
      messageDeleted: {
        title: 'Mensagem excluída',
        description: 'Uma mensagem foi removida.',
      },
      conversationCreated: {
        title: 'Conversa iniciada',
        description: 'Existe uma nova conversa.',
      },
      conversationShared: {
        title: 'Conversa compartilhada',
        description: 'Alguém compartilhou uma conversa com pessoas ou por um link.',
      },
      taskAssigned: {
        title: 'Tarefa atribuída',
        description: 'Uma tarefa recebeu um responsável.',
      },
      taskCompleted: {
        title: 'Tarefa concluída',
        description: 'Uma tarefa foi marcada como concluída.',
      },
      fileUploaded: {
        title: 'Arquivo enviado',
        description: 'Um arquivo terminou de ser enviado.',
      },
      appPublished: {
        title: 'App publicado',
        description: 'Um app recebeu um link de compartilhamento.',
      },
      integrationInstalled: {
        title: 'Integração instalada',
        description: 'Alguém instalou uma integração.',
      },
      integrationUninstalled: {
        title: 'Integração removida',
        description: 'Alguém desinstalou uma integração.',
      },
    },
    version: 'v{version}',
    webhooksOnly: 'Somente webhooks',
    webhooksAndPlugins: 'Webhooks e plugins',
    needs: 'Os plugins precisam de “{permission}”',
  },
} as const satisfies Translation<Catalog['platform']>;
