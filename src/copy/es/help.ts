/** Spanish: the `help` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const help = {
  panel: {
    title: 'Ayuda',
    label: 'Centro de ayuda',
    back: 'Centro de ayuda',
    aboutPage: 'Acerca de esta página',
    topics: 'Explorar temas',
    topicArticles: 'Artículos de {topic}',
    loading: 'Cargando la ayuda',
    errorTitle: 'No se pudo cargar la ayuda',
    empty: 'Aún no hay artículos de ayuda.',
    emptyDescription: 'Los artículos que escriba tu equipo aparecerán aquí.',
    more: 'Más ayuda',
  },
  article: {
    notFound: 'Este artículo no está disponible',
    notFoundDescription: 'Puede que se haya movido. Busca en el centro de ayuda o explora sus temas.',
    errorTitle: 'No se pudo cargar este artículo',
    stillStuck: '¿Sigues atascado? Cuéntanos qué pasó y lo revisaremos.',
  },
  actions: {
    helpCenter: 'Centro de ayuda',
    whatsNew: 'Novedades',
    feedback: 'Enviar comentarios',
    support: 'Contactar con soporte',
    shortcuts: 'Atajos de teclado',
  },
  headerButton: {
    label: 'Ayuda',
    labelFor: 'Ayuda sobre {page}',
    unread: 'Hay novedades que no has visto',
  },
  categories: {
    basics: {
      title: 'Primeros pasos',
      description: 'Orientarte y dejarlo todo listo.',
    },
    chat: {
      title: 'Chat',
      description: 'Conversaciones, archivos en ellas y respuestas.',
    },
    work: {
      title: 'Archivos y documentos',
      description: 'Subir, organizar y escribir.',
    },
    personalize: {
      title: 'Apariencia y accesibilidad',
      description: 'Temas, tamaño del texto, movimiento y contraste.',
    },
    account: {
      title: 'Cuenta y privacidad',
      description: 'Iniciar sesión, tus datos y quién ve qué.',
    },
    other: {
      title: 'Más',
      description: 'Todo lo demás.',
    },
  },
  feedback: {
    title: 'Enviar comentarios',
    description: 'Cuéntanos qué funciona, qué no y qué te gustaría después.',
    supportTitle: 'Contactar con soporte',
    supportDescription: 'Cuéntanos qué necesitas y cómo podemos ayudarte. Leemos todos los mensajes.',
    categories: {
      bug: {
        label: 'Algo no funciona',
        description: 'Un error, un fallo o algo que no funciona.',
      },
      idea: {
        label: 'Una idea',
        description: 'Algo que mejoraría {appName} para ti.',
      },
      praise: {
        label: 'Algo que me gusta',
        description: 'Lo que funciona bien, para que siga así.',
      },
      other: {
        label: 'Otra cosa',
        description: 'Una pregunta o algo que no encaja en lo anterior.',
      },
    },
    diagnostics: {
      label: 'Diagnóstico',
      appVersion: 'Versión de la app',
      platform: 'Plataforma',
      os: 'Sistema',
      locale: 'Idioma',
      route: 'Página',
      noRoute: 'Ninguna',
    },
    screenshot: {
      label: 'Capturas de pantalla',
      description: 'Opcional. Hasta {count} imágenes de lo que ves.',
      add: 'Añadir una captura de pantalla',
      uploading: 'Subiendo',
      remove: 'Quitar {name}',
      uploaded: 'Se añadió {name}',
      failed: 'No se pudo añadir {name}',
      waiting: 'Espera a que terminen de subirse las capturas.',
    },
    cancel: 'Cancelar',
    sent: 'Gracias. Se enviaron tus comentarios.',
    failed: 'No se enviaron tus comentarios',
  },
  whatsNew: {
    title: 'Novedades',
    label: 'Notas de la versión',
    errorTitle: 'No se pudieron cargar las notas de la versión',
    picture: 'Novedades de la {version}',
  },
  settings: {
    title: 'Ayuda y comentarios',
    helpCenter: 'Respuestas a las preguntas habituales, con búsqueda, para cada parte de {appName}.',
    whatsNew: 'Notas de la versión de cada versión.',
    whatsNewUnread: 'Notas de la versión de cada versión. Hay notas que no has leído.',
    feedback: 'Informa de un problema o comparte una idea.',
    support: 'Recibe ayuda de una persona.',
  },
  palette: {
    helpCenter: 'Abrir la ayuda',
    whatsNew: 'Mostrar las novedades',
    feedback: 'Enviar comentarios',
    keywords: {
      helpCenter: 'ayuda soporte preguntas frecuentes pregunta cómo docs documentación',
      whatsNew: 'novedades notas de la versión registro de cambios actualizaciones versión',
      feedback: 'comentarios error informe problema idea sugerencia soporte',
    },
  },
} as const satisfies Translation<Catalog['help']>;
