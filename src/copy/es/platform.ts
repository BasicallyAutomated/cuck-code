/** Spanish: the `platform` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const platform = {
  language: {
    title: 'Idioma',
    description: 'El idioma de la app y cómo se escriben las fechas y los números.',
    label: 'Idioma',
    note: 'La app se recarga en el idioma que elijas.',
    system: 'Predeterminado del sistema',
    names: {
      en: 'English',
      de: 'Deutsch',
      ar: 'العربية',
      es: 'Español',
      pt: 'Português',
    },
  },
  tours: {
    label: 'Recorrido de bienvenida',
    shell: {
      nav: {
        title: 'Tus pestañas',
        body: 'Todo en {appName} está a una pestaña de distancia. Elige una pestaña para ir a ella.',
      },
      search: {
        title: 'Encuentra lo que sea',
        body: 'Busca conversaciones y salta a cualquier página o comando desde aquí.',
      },
      notifications: {
        title: 'Mantente al tanto',
        body: 'Las menciones, respuestas y novedades se reúnen aquí.',
      },
      account: {
        title: 'Tu cuenta',
        body: 'Tu perfil, tus ajustes y tu plan están detrás de tu foto.',
      },
    },
  },
  dev: {
    flags: {
      title: 'Indicadores de funciones',
      description:
        'Indicadores remotos tal como los respondió el motor de la app. Los cambios manuales solo se aplican en este dispositivo.',
      label: 'Indicadores de funciones',
    },
    analytics: {
      title: 'Analítica',
      description:
        'Los eventos solo se registran después de dar el consentimiento. Eventos recientes en este dispositivo:',
      consent: 'Consentimiento de analítica',
      consentDescription: 'Lo que establece un aviso de consentimiento. Desactivado no registra nada.',
      empty: 'Aún no hay eventos',
      emptyDescription: 'Da tu consentimiento y usa la app: los eventos aparecerán aquí.',
      label: 'Eventos recientes',
      event: 'Evento',
      props: 'Propiedades',
    },
    tours: {
      title: 'Recorridos',
      description:
        'Cada recorrido se muestra una sola vez por usuario. Restablécelos para verlos de nuevo en la próxima página.',
      reset: 'Restablecer recorridos',
      done: 'Recorridos restablecidos',
    },
  },
  scopes: {
    profileRead: {
      title: 'Ver tu nombre y tu foto',
      description: 'Tu perfil, no tu correo ni tu contraseña.',
    },
    conversationsRead: {
      title: 'Ver tus conversaciones',
      description: 'Sus títulos y quién participa, incluidas las compartidas.',
    },
    conversationsWrite: {
      title: 'Crear y modificar conversaciones',
      description: 'Iniciarlas, cambiarles el nombre y archivarlas.',
    },
    messagesRead: {
      title: 'Leer tus mensajes',
      description: 'Todo lo que escribieron tú y el asistente.',
    },
    messagesWrite: {
      title: 'Enviar mensajes en tu nombre',
      description: 'Los mensajes aparecen con tu nombre.',
    },
    filesRead: {
      title: 'Ver tus archivos',
      description: 'Descargar cualquier archivo que puedas abrir.',
    },
    filesWrite: {
      title: 'Añadir y modificar archivos',
      description: 'Subir, cambiar de nombre y mover archivos.',
    },
    documentsRead: {
      title: 'Leer tus documentos',
      description: 'Su texto y sus versiones.',
    },
    documentsWrite: {
      title: 'Editar tus documentos',
      description: 'Crearlos, modificarlos y eliminarlos.',
    },
    appsRead: {
      title: 'Ver tus apps',
      description: 'Su contenido y sus datos.',
    },
    appsWrite: {
      title: 'Modificar tus apps',
      description: 'Editarlas, publicarlas y eliminarlas.',
    },
    webhooksManage: {
      title: 'Gestionar webhooks',
      description: 'Enviar tus eventos a otros servicios.',
    },
  },
  code: '{code}',
  scopeCode: '{scope}',
  pluginGroups: {
    permissions: 'Puede',
    adds: 'Añade',
    events: 'Escucha',
  },
  scopeAccess: {
    read: 'Puede ver',
    write: 'Puede hacer',
  },
  scopeResources: {
    profile: 'Perfil',
    conversations: 'Conversaciones',
    messages: 'Mensajes',
    files: 'Archivos',
    documents: 'Documentos',
    apps: 'Apps',
    webhooks: 'Webhooks',
  },
  permissions: {
    storage: {
      title: 'Guardar sus propias notas',
      description: 'Pequeños ajustes y texto que guarda para ti.',
    },
    notify: {
      title: 'Mostrar avisos breves',
      description: 'Un mensaje en la esquina de la pantalla.',
    },
    messagesRead: {
      title: 'Leer los mensajes sobre los que lo ejecutas',
      description: 'Solo el mensaje que elijas y los mensajes nuevos si pide eventos de mensajes.',
    },
    conversationsRead: {
      title: 'Ver el título de la conversación abierta',
      description: 'No sus mensajes.',
    },
    composerWrite: {
      title: 'Escribir en tu cuadro de mensaje',
      description: 'Puede añadir texto; solo tú puedes enviarlo.',
    },
  },
  extensionPoints: {
    commands: 'Comandos en la paleta de comandos',
    panels: 'Paneles laterales',
    messageActions: 'Acciones en los mensajes',
    settingsSections: 'Ajustes',
    tools: 'Herramientas que puede usar el asistente',
  },
  events: {
    groups: {
      messages: 'Mensajes',
      conversations: 'Conversaciones',
      tasks: 'Tareas',
      files: 'Archivos',
      apps: 'Apps',
      integrations: 'Integraciones',
    },
    types: {
      messageCreated: {
        title: 'Mensaje creado',
        description: 'Alguien, o el asistente, escribió un mensaje.',
      },
      messageUpdated: {
        title: 'Mensaje editado',
        description: 'Cambió el texto de un mensaje.',
      },
      messageDeleted: {
        title: 'Mensaje eliminado',
        description: 'Se quitó un mensaje.',
      },
      conversationCreated: {
        title: 'Conversación iniciada',
        description: 'Existe una conversación nueva.',
      },
      conversationShared: {
        title: 'Conversación compartida',
        description: 'Alguien compartió una conversación con personas o mediante un enlace.',
      },
      taskAssigned: {
        title: 'Tarea asignada',
        description: 'Una tarea recibió a alguien responsable.',
      },
      taskCompleted: {
        title: 'Tarea completada',
        description: 'Una tarea se marcó como terminada.',
      },
      fileUploaded: {
        title: 'Archivo subido',
        description: 'Un archivo terminó de subirse.',
      },
      appPublished: {
        title: 'App publicada',
        description: 'Una app recibió un enlace para compartir.',
      },
      integrationInstalled: {
        title: 'Integración instalada',
        description: 'Alguien instaló una integración.',
      },
      integrationUninstalled: {
        title: 'Integración eliminada',
        description: 'Alguien desinstaló una integración.',
      },
    },
    version: 'v{version}',
    webhooksOnly: 'Solo webhooks',
    webhooksAndPlugins: 'Webhooks y plugins',
    needs: 'Los plugins necesitan «{permission}»',
  },
} as const satisfies Translation<Catalog['platform']>;
