/** Spanish: the `reach` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const reach = {
  link: {
    copy: 'Copiar enlace',
    copied: 'Enlace copiado',
    copyFailed: 'No se pudo copiar el enlace',
  },
  share: {
    label: 'Compartir en',
    regionLabel: 'Lo que compartiste',
    errorTitle: 'No se pudo leer lo que compartiste',
    empty: {
      title: 'Nada que compartir',
      description: 'Comparte texto, un enlace o archivos con {appName} desde otra app y elige aquí adónde van.',
    },
    groups: {
      new: 'Empezar algo nuevo',
      conversations: 'Enviar a una conversación',
    },
    noConversations: 'No hay conversaciones recientes',
    newChat: {
      title: 'Chat nuevo',
      description: 'Empezar una conversación con ello',
    },
    document: {
      title: 'Documento nuevo',
      description: 'Guardar el texto como documento',
    },
    files: {
      title: 'Guardar en Archivos',
      description: 'Subir los archivos a tus Archivos',
    },
    conversationDescription: 'Añadirlo a tu respuesta',
    failed: 'No se pudo compartir ahí. Inténtalo de nuevo.',
    savedFiles: {
      one: 'Se guardó {count} archivo en Archivos',
      other: 'Se guardaron {count} archivos en Archivos',
    },
  },
} as const satisfies Translation<Catalog['reach']>;
