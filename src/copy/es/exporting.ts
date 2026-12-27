/** Spanish: the `exporting` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const exporting = {
  action: 'Exportar…',
  dialog: {
    conversationTitle: 'Exportar conversación',
    documentTitle: 'Exportar documento',
    description: 'El archivo se genera en este dispositivo con lo que puedes ver.',
    format: 'Formato',
    include: 'Incluir',
    loading: 'Preparando tu exportación…',
  },
  formats: {
    markdown: {
      label: 'Markdown',
      description: 'Texto legible con su formato, para notas y otras apps (.md).',
    },
    json: {
      label: 'JSON',
      description: 'Todos los campos tal como los guarda la app, para scripts y copias de seguridad (.json).',
    },
    html: {
      label: 'Página web',
      description: 'Una página que se abre en cualquier navegador (.html).',
    },
    pdf: {
      label: 'PDF',
      description: 'Abre una vista de impresión. Elige Guardar como PDF como impresora.',
    },
  },
  options: {
    metadata: {
      label: 'Fechas y detalles',
      description: 'Cuándo se envió cada mensaje y el modelo que respondió.',
    },
    attachments: {
      label: 'Adjuntos',
      description: 'Cada archivo como un enlace.',
    },
    citations: {
      label: 'Fuentes',
      description: 'Las fuentes que cita una respuesta.',
    },
    toolCalls: {
      label: 'Llamadas a herramientas',
      description: 'Las herramientas que usó una respuesta, con lo que entró y lo que salió.',
    },
    thinking: {
      label: 'Razonamiento',
      description: 'El razonamiento del modelo antes de responder.',
    },
  },
  actions: {
    download: 'Descargar',
    copy: 'Copiar',
    print: 'Abrir la vista de impresión',
  },
  announce: {
    downloaded: 'Exportación descargada',
    copied: 'Exportación copiada',
    failed: 'No se pudo exportar. {reason}',
    loadFailed: 'No se pudo cargar lo que exportas. {reason}',
  },
  file: {
    untitled: 'Sin título',
    author: {
      user: 'Tú',
      assistant: 'Asistente',
      system: 'Aviso',
    },
    exported: 'Exportado el {date}',
    messages: {
      one: '{count} mensaje',
      other: '{count} mensajes',
    },
    model: 'Modelo: {model}',
    edited: 'Editado',
    deleted: 'Este mensaje se eliminó.',
    failed: 'Esta respuesta no se completó.',
    thinking: 'Razonamiento',
    toolCall: 'Llamada a herramienta: {name}',
    toolInput: 'Entrada',
    toolResult: 'Resultado',
    toolFailed: 'Falló',
    sources: 'Fuentes',
    attachments: 'Adjuntos',
    document: 'Documento: {title} (versión {version})',
    app: 'App: {title} (versión {version})',
    images: 'Imágenes generadas: {prompt}',
    call: 'Llamada',
    approval: 'Aprobación: {title} ({status})',
    research: 'Investigación: {title} ({count} fuentes)',
    references: 'También en este mensaje',
  },
  print: {
    region: 'Vista de impresión de «{title}»',
    back: 'Atrás',
    save: 'Guardar como PDF',
    hint: 'Para conservar un PDF, elige Guardar como PDF como impresora.',
    eyebrow: {
      conversation: 'Conversación',
      document: 'Documento',
    },
    loading: 'Cargando la vista de impresión…',
    error: 'No se pudo cargar la vista de impresión',
    pageTitle: '{title} – {appName}',
  },
} as const satisfies Translation<Catalog['exporting']>;
