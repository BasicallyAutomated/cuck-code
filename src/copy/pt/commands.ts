/** Portuguese: the `commands` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const commands = {
  help: {
    show: {
      title: {
        standard: 'Mostrar os comandos',
      },
      description: {
        standard: 'Mostra todos os comandos e as teclas que os acompanham',
      },
    },
  },
  session: {
    clear: {
      title: { cuck: 'Limpar a conversa', standard: 'Limpar a conversa' },
      description: {
        cuck: 'Começar do zero neste chat: nada de antes é lembrado; as mensagens anteriores ficam recolhidas',
        standard: 'Começar do zero neste chat: nada de antes é lembrado; as mensagens anteriores ficam recolhidas',
      },
    },
    compact: {
      title: {
        standard: 'Compactar a conversa',
      },
      description: {
        standard: 'Resume agora os turnos antigos; diga depois o que manter: [foco]',
      },
    },
    new: {
      title: {
        standard: 'Iniciar uma nova sessão',
      },
      description: {
        standard: 'Recomeça do zero com uma nova sessão neste projeto',
      },
    },
    resume: {
      title: {
        standard: 'Retomar uma sessão anterior',
      },
      description: {
        standard: 'Mostra as sessões deste projeto ou retoma uma de onde parou',
      },
    },
    watch: {
      title: {
        standard: 'Visualização ao vivo',
      },
      description: {
        standard: 'Veja uma sessão em andamento trabalhando ao vivo',
      },
    },
  },
  model: {
    select: {
      title: {
        standard: 'Escolher um modelo',
      },
      description: {
        standard: 'Mostra os modelos ou muda para o que você indicar',
      },
    },
    effort: {
      title: {
        standard: 'Definir o esforço',
      },
      description: {
        standard: 'Mostra quanto o modelo pensa ou o altera (low, medium, high, max)',
      },
    },
  },
  mode: {
    select: {
      title: {
        standard: 'Definir o modo de permissões',
      },
      description: {
        standard: 'Mostra o modo de permissões ou o altera (ask, acceptEdits, plan, bypass)',
      },
    },
  },
  run: {
    stop: {
      title: {
        standard: 'Parar tudo',
      },
      description: {
        standard: 'Para agora mesmo o turno em andamento e tudo o que ele iniciou',
      },
    },
  },
  checkpoint: {
    manage: {
      title: {
        standard: 'Pontos de verificação',
      },
      description: {
        standard: 'Mostra os pontos de verificação, salva um ou volta a um',
      },
    },
  },
  memory: {
    remember: {
      title: {
        standard: 'Lembrar disto',
      },
      description: {
        standard: 'Guarda o que você digitar a seguir como memória para sessões futuras',
      },
    },
  },
  agents: {
    list: {
      title: {
        standard: 'Subagentes',
      },
      description: {
        standard: 'Mostra os subagentes que o agente iniciou',
      },
    },
  },
  machines: {
    list: {
      title: {
        standard: 'Máquinas',
      },
      description: {
        standard: 'Mostra as máquinas de trabalho e o quanto cada uma está ocupada',
      },
    },
  },
  review: {
    run: {
      title: {
        standard: 'Revisar as alterações',
      },
      description: {
        standard: 'Pede ao revisor que examine as alterações feitas até agora',
      },
    },
  },
  project: {
    init: {
      title: {
        standard: 'Conhecer o projeto',
      },
      description: {
        standard:
          'Lê o projeto e propõe seu resumo, mapa de módulos, glossário e comandos (adicione refresh para atualizá-los)',
      },
    },
  },
  plan: {
    start: {
      title: {
        standard: 'Planejar antes de mudar qualquer coisa',
      },
      description: {
        standard: 'Muda para o modo plano: ler, perguntar e escrever um plano; nada muda até você aprovar',
      },
    },
    close: {
      title: {
        standard: 'Fechar o plano',
      },
      description: {
        standard:
          'Fecha o plano quando estiver pronto ou você passar para outra coisa (também /plan done); os passos abertos ficam nele como pendentes',
      },
    },
  },
  loop: {
    run: {
      title: {
        standard: 'Repetir até valer',
      },
      description: {
        standard:
          'Repete uma instrução até uma condição valer ou chegar a um número: [N times] [until <condição>:] <instrução> (no máximo 25 execuções)',
      },
    },
  },
  prompt: {
    insert: {
      title: {
        standard: 'Inserir uma instrução salva',
      },
      description: {
        standard: 'Coloca uma das suas instruções salvas no campo da mensagem: /prompt [título]',
      },
    },
  },
  auth: {
    login: {
      title: {
        standard: 'Entrar',
      },
      description: {
        standard: 'Entra neste dispositivo',
      },
    },
  },
  directory: {
    add: {
      title: { standard: 'Adicionar uma pasta' },
      description: { standard: 'Mostra as pastas desta sessão ou adiciona outra em que o agente pode trabalhar' },
    },
    change: {
      title: { standard: 'Mudar o diretório de trabalho' },
      description: { standard: 'Mostra o diretório de trabalho ou entra numa pasta dentro das da sessão' },
    },
  },
  style: {
    select: {
      title: { standard: 'Escolher um estilo de saída' },
      description: { standard: 'Mostra os estilos de saída ou muda para um (os seus ficam na pasta output-styles)' },
    },
  },
  side: {
    ask: {
      title: { standard: 'Fazer uma pergunta à parte' },
      description: {
        standard: 'Pergunte algo à parte enquanto o trabalho continua; nunca entra na conversa principal',
      },
    },
  },
  feedback: {
    send: {
      title: { standard: 'Escrever comentários' },
      description: {
        standard: 'Salva seus comentários em um arquivo neste computador para você enviar; nada é enviado daqui',
      },
    },
  },
  release: {
    notes: {
      title: { standard: 'Notas da versão' },
      description: { standard: 'Mostra o que mudou nas últimas versões' },
    },
  },
  config: {
    edit: {
      title: {
        standard: 'Configurações',
      },
      description: {
        standard: 'Mostra as configurações ou altera uma',
      },
    },
  },
  app: {
    exit: {
      title: {
        standard: 'Sair',
      },
      description: {
        standard: 'Sai da sessão',
      },
    },
  },
} as const satisfies Translation<Catalog['commands']>;
