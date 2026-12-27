/** Portuguese: the `exporting` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const exporting = {
  action: 'Exportar…',
  dialog: {
    conversationTitle: 'Exportar conversa',
    documentTitle: 'Exportar documento',
    description: 'O arquivo é gerado neste dispositivo com o que você pode ver.',
    format: 'Formato',
    include: 'Incluir',
    loading: 'Preparando sua exportação…',
  },
  formats: {
    markdown: {
      label: 'Markdown',
      description: 'Texto legível com sua formatação, para notas e outros apps (.md).',
    },
    json: {
      label: 'JSON',
      description: 'Todos os campos como o app os guarda, para scripts e backups (.json).',
    },
    html: {
      label: 'Página da web',
      description: 'Uma página que abre em qualquer navegador (.html).',
    },
    pdf: {
      label: 'PDF',
      description: 'Abre uma visualização de impressão. Escolha Salvar como PDF como impressora.',
    },
  },
  options: {
    metadata: {
      label: 'Datas e detalhes',
      description: 'Quando cada mensagem foi enviada e o modelo que respondeu.',
    },
    attachments: {
      label: 'Anexos',
      description: 'Cada arquivo como um link.',
    },
    citations: {
      label: 'Fontes',
      description: 'As fontes que uma resposta cita.',
    },
    toolCalls: {
      label: 'Chamadas de ferramentas',
      description: 'As ferramentas que uma resposta usou, com o que entrou e o que saiu.',
    },
    thinking: {
      label: 'Raciocínio',
      description: 'O raciocínio do modelo antes de responder.',
    },
  },
  actions: {
    download: 'Baixar',
    copy: 'Copiar',
    print: 'Abrir a visualização de impressão',
  },
  announce: {
    downloaded: 'Exportação baixada',
    copied: 'Exportação copiada',
    failed: 'Não foi possível exportar. {reason}',
    loadFailed: 'Não foi possível carregar o que você está exportando. {reason}',
  },
  file: {
    untitled: 'Sem título',
    author: {
      user: 'Você',
      assistant: 'Assistente',
      system: 'Aviso',
    },
    exported: 'Exportado em {date}',
    messages: {
      one: '{count} mensagem',
      other: '{count} mensagens',
    },
    model: 'Modelo: {model}',
    edited: 'Editada',
    deleted: 'Esta mensagem foi excluída.',
    failed: 'Esta resposta não foi concluída.',
    thinking: 'Raciocínio',
    toolCall: 'Chamada de ferramenta: {name}',
    toolInput: 'Entrada',
    toolResult: 'Resultado',
    toolFailed: 'Falhou',
    sources: 'Fontes',
    attachments: 'Anexos',
    document: 'Documento: {title} (versão {version})',
    app: 'App: {title} (versão {version})',
    images: 'Imagens geradas: {prompt}',
    call: 'Chamada',
    approval: 'Aprovação: {title} ({status})',
    research: 'Pesquisa: {title} ({count} fontes)',
    references: 'Também nesta mensagem',
  },
  print: {
    region: 'Visualização de impressão de “{title}”',
    back: 'Voltar',
    save: 'Salvar como PDF',
    hint: 'Para guardar um PDF, escolha Salvar como PDF como impressora.',
    eyebrow: {
      conversation: 'Conversa',
      document: 'Documento',
    },
    loading: 'Carregando a visualização de impressão…',
    error: 'Não foi possível carregar a visualização de impressão',
    pageTitle: '{title} – {appName}',
  },
} as const satisfies Translation<Catalog['exporting']>;
