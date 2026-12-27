/** Spanish: the `settings` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const settings = {
  profile: {
    picture: 'Foto de {name}',
  },
  groups: {
    label: 'Grupos de ajustes',
    general: { title: 'General', summary: 'Chat, notificaciones, ayuda y versión' },
    appearance: { title: 'Apariencia e idioma', summary: 'Tema, zoom, accesibilidad e idioma' },
    ai: { title: 'Cuentas de IA y modelos', summary: 'Tus cuentas de IA, Claude Code y lo que sabe la IA' },
    machines: {
      title: 'Máquinas y trabajadores',
      summary: 'Ordenadores que trabajan para esta app y copias emparejadas',
    },
    connections: { title: 'Conexiones', summary: 'Hub, Claude Code, servidores MCP y tu red' },
    data: { title: 'Proyectos y datos', summary: 'Memoria y conversaciones importadas' },
    privacy: { title: 'Privacidad y seguridad', summary: 'Historial, aprobaciones y gobernanza' },
    advanced: { title: 'Avanzado', summary: 'Herramientas que faltan y ajustes de plugins' },
  },
  nav: {
    back: 'Todos los ajustes',
    loading: 'Cargando {section}',
  },
  search: {
    label: 'Buscar en ajustes',
    placeholder: 'Buscar en ajustes',
    results: 'Ajustes encontrados',
    path: '{group} › {section}',
    empty: 'Ningún ajuste coincide con «{query}»',
    terms: {
      version: 'Versión y compilación',
      themes: 'Temas de la marca',
      myAccounts: {
        add: 'Añadir una cuenta de IA',
        billedTo: 'Se factura a',
        pools: 'Quién paga qué',
      },
      claudeAccounts: {
        keys: 'Claves de Anthropic',
        signIn: 'Iniciar sesión en una cuenta de Claude',
        projects: 'La cuenta con la que trabaja cada proyecto',
        rollover: 'Cuando una cuenta llega a su límite',
      },
      personalization: {
        aboutYou: 'Qué debe saber la IA de ti',
        respond: 'Cómo debe responder',
      },
      memory: {
        use: 'Usar la memoria',
        review: 'Notas por revisar',
      },
      approvals: {
        trust: 'Políticas de confianza',
        modes: 'Modos de permiso al programar',
        routing: 'Quién aprueba qué',
        expiry: 'Cuándo caducan las solicitudes',
        oneTap: 'Aprobar con un toque',
      },
      uploadLimits: {
        size: 'Archivo más grande para subir',
        import: 'Límite de importación',
        quota: 'Cuota de almacenamiento',
      },
      mcpServers: {
        add: 'Añadir un servidor MCP',
        allowlists: 'Herramientas permitidas',
        credentials: 'Credenciales del servidor',
      },
      credentials: {
        keys: 'Claves de API y tokens',
        logins: 'Inicios de sesión y contraseñas',
        placeholders: 'Marcadores de credenciales',
      },
      governance: {
        safety: 'Análisis de seguridad',
        costs: 'Costes por función',
        tiers: 'Informe de niveles',
        policy: 'Política de IA',
        webSearch: 'Búsqueda web',
      },
      capabilityGaps: 'Herramientas que pidió la IA',
      server: 'Conectar a un servidor',
      accounts: {
        addPerson: 'Añadir una persona',
        admins: 'Administradores',
        resetPassword: 'Fijar la contraseña de alguien',
        members: 'Miembros de la organización',
        newOrganization: 'Nueva organización',
        changePassword: 'Cambiar tu contraseña',
        autohub: 'Inicio de sesión con AutoHUB',
      },
      folders: {
        folder: 'Carpeta de cada proyecto',
        test: 'Comando de pruebas',
      },
      network: 'Contraseña de la página',
      swarm: {
        swarm: 'Enjambre',
        pair: 'Emparejar otra instancia',
      },
      appLink: {
        link: 'Vincular a un hub',
        unlink: 'Desvincular del hub',
      },
      mcpConnections: {
        clients: 'Clientes MCP que se conectan',
        writes: 'Prohibir permisos de escritura',
      },
      import: 'Importar desde otra app',
      help: {
        center: 'Centro de ayuda',
        feedback: 'Enviar comentarios',
      },
    },
  },
  memory: {
    summary: {
      one: '{notes} nota, {review} por revisar',
      other: '{notes} notas, {review} por revisar',
    },
    manage: 'Gestionar la memoria',
    pinnedCount: '{count} fijadas',
    reviewCount: '{count} por revisar',
    row: {
      more: 'Más acciones: {excerpt}',
      history: 'Historial',
      pin: 'Fijar',
      unpin: 'Dejar de fijar',
      edit: 'Editar',
      forget: 'Olvidar',
    },
  },
  appearance: {
    title: 'Aspecto',
    description: 'El modo claro, el oscuro y el zoom se guardan solo en este dispositivo.',
    theme: {
      label: 'Tema',
      description: 'Usa el del sistema o elige siempre claro u oscuro.',
      system: 'Sistema',
      light: 'Claro',
      dark: 'Oscuro',
    },
    zoom: {
      label: 'Zoom',
      description: 'Haz todo lo de la app más grande o más pequeño.',
      level: '{percent}%',
      browser: 'Usa el zoom del navegador para ver todo más grande o más pequeño.',
      browserTouch: 'Pellizca para ampliar o cambia el tamaño del texto en los ajustes del navegador.',
      shortcuts: 'Atajos de teclado',
      separator: '·',
    },
  },
  account: {
    label: 'Ajustes de la cuenta',
    notificationsLabel: 'Ajustes de notificaciones',
    dataPrivacyLabel: 'Ajustes de datos y privacidad',
    errorTitle: 'No se pudieron cargar tus ajustes',
    saveFailed: 'No se guardó el cambio',
  },
  general: {
    title: 'Chat',
    sendOnEnter: {
      label: 'Enviar con Intro',
      description: 'Si está desactivado, Intro añade una línea nueva y el botón de enviar envía.',
    },
    showTimestamps: {
      label: 'Mostrar la hora',
      description: 'Muestra la hora junto a cada mensaje.',
    },
    compactMessages: {
      label: 'Mensajes compactos',
      description: 'Usa menos espacio entre los mensajes.',
    },
  },
  region: {
    title: 'Zona horaria',
    timeZone: {
      label: 'Zona horaria',
      description:
        'La hora que usan los agentes, Claude Code y los avisos de la app. Empieza siendo la de este dispositivo; un cambio se aplica desde la siguiente respuesta.',
      failed: 'No se pudo guardar la zona horaria',
    },
  },
  notifications: {
    title: 'Notificaciones',
    desktop: {
      label: 'Notificaciones de escritorio',
      description: 'Recibe un aviso cuando termine una respuesta mientras la app está en segundo plano.',
    },
    sound: {
      label: 'Sonido de notificación',
      description: 'Reproduce un sonido con cada notificación.',
    },
  },
  dataPrivacy: {
    title: 'Datos y privacidad',
    saveHistory: {
      label: 'Guardar el historial de chats',
      description: 'Conserva tus conversaciones para poder volver a ellas.',
    },
    shareUsageData: {
      label: 'Compartir datos de uso',
      description: 'Envía estadísticas de uso anónimas para ayudar a mejorar {appName}.',
    },
  },
  about: {
    title: 'Acerca de',
    name: '{appName}',
    version: 'Versión {version}',
    build: 'Compilación {build}',
    licences: {
      open: 'Licencias de código abierto',
      title: 'Licencias de código abierto',
      description:
        '{appName} está hecho con software de código abierto. Estos avisos enumeran cada paquete con su licencia y derechos de autor.',
      label: 'Avisos de licencia',
      text: 'Avisos de software de terceros',
      errorTitle: 'No se pudieron cargar los avisos de licencia',
      empty: {
        title: 'No hay avisos que mostrar',
        description: 'Esta compilación no incluye sus avisos de licencia.',
      },
    },
  },
} as const satisfies Translation<Catalog['settings']>;
