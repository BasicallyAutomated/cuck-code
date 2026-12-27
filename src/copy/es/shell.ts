/** Spanish: the `shell` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const shell = {
  skipToContent: 'Saltar al contenido principal',
  primaryNav: 'Principal',
  routes: {
    chat: 'Chat',
    lab: 'Laboratorio',
    agents: 'Agentes',
    code: 'Código',
    integrations: 'Integraciones',
    approvals: 'Aprobaciones',
    fleet: 'Máquinas',
    attention: 'Atención',
    databases: 'Bases de datos',
    shared: 'Chat compartido',
    // @gen:route-titles
    settings: 'Ajustes',
    gallery: 'Galería de componentes',
    link: 'Abriendo el enlace',
    share: 'Compartir en…',
  },
  pageTitle: '{page} – {appName}',
  governance: { title: 'Gobernanza', missingTools: 'Herramientas que faltan' },
  accounts: { people: 'Personas', organization: 'Organización', password: 'Métodos de inicio de sesión' },
  navMore: {
    label: 'Más',
    title: 'Más destinos',
  },
  commands: {
    goTo: 'Ir a {page}',
  },
  textMenu: {
    label: 'Texto',
    cut: 'Cortar',
    copy: 'Copiar',
    paste: 'Pegar',
    selectAll: 'Seleccionar todo',
  },
  sidebar: {
    toggle: 'Mostrar u ocultar la barra lateral',
    open: 'Abrir la barra lateral',
  },
  account: {
    navLabel: 'Perfil',
    open: 'Perfil y ajustes',
    openNamed: '{name}: perfil y ajustes',
    settings: 'Ajustes',
    fullscreen: 'Pantalla completa',
    personal: 'Personal',
    organization: '{name}',
    hub: '{name} · AutoHUB',
    thisApp: 'Este {appName}',
    openNamedIn: '{name} en {account}: perfil y ajustes',
  },
  back: 'Atrás',
  loadingPage: 'Cargando la página',
  notFound: {
    title: 'Página no encontrada',
    heading: 'Esta página no existe',
    description: 'Puede que la dirección esté mal escrita o que la página se haya movido.',
    action: 'Ir a {page}',
  },
  notShown: {
    machines: {
      heading: 'Ahora no tienes ninguna máquina',
      description: 'Un administrador decide quién usa cada máquina.',
    },
  },
  pageError: {
    title: 'No se pudo mostrar esta página',
  },
  appError: {
    title: '{appName} tuvo un problema',
    description: 'Normalmente se soluciona recargando.',
    reload: 'Recargar',
  },
  collection: {
    loadMore: 'Cargar más',
    end: 'Has llegado al final de la lista.',
    loadMoreFailed: 'No se pudieron cargar más elementos',
  },
  boot: {
    noscript: '{appName} necesita JavaScript para funcionar.',
    failed: '{appName} no pudo iniciarse. Recarga para intentarlo de nuevo.',
  },
  palette: {
    label: 'Paleta de comandos',
    placeholder: 'Busca o salta a…',
    navLabel: 'Buscar',
    open: 'Búsqueda y comandos',
    groups: {
      goTo: 'Ir a',
      commands: 'Comandos',
      actions: 'Acciones',
    },
    actions: {
      newChat: 'Chat nuevo',
      themeDark: 'Cambiar al tema oscuro',
      themeLight: 'Cambiar al tema claro',
      settings: 'Abrir los ajustes',
      shortcuts: 'Mostrar los atajos de teclado',
    },
    keywords: {
      newChat: 'conversación iniciar redactar mensaje',
      theme: 'apariencia oscuro claro modo color',
      settings: 'preferencias opciones cuenta perfil',
      shortcuts: 'teclas teclado atajos ayuda',
    },
    sources: {
      conversations: 'Conversaciones',
      projects: 'Proyectos',
      memories: 'Notas de memoria',
      knowledgeBases: 'Bases de conocimiento',
    },
  },
  shortcuts: {
    title: 'Atajos de teclado',
    description: 'Los atajos funcionan en cualquier parte de {appName}, salvo que estés escribiendo en un campo.',
    listLabel: 'Atajos de teclado',
    or: 'o',
    then: 'luego',
    names: {
      palette: 'Abrir la paleta de comandos',
      help: 'Mostrar los atajos de teclado',
      zoomIn: 'Acercar',
      zoomOut: 'Alejar',
      zoomReset: 'Restablecer el zoom',
    },
  },
  notifications: {
    title: 'Notificaciones',
    navLabel: 'Actividad',
    open: 'Notificaciones',
    openRail: 'Actividad y notificaciones',
    listLabel: 'Notificaciones',
    regionLabel: 'Notificaciones',
    errorTitle: 'No se pudieron cargar tus notificaciones',
    empty: {
      title: 'Estás al día',
      description: 'Las menciones, respuestas y mensajes nuevos aparecerán aquí.',
    },
    markAllRead: 'Marcar todo como leído',
    markFailed: 'No se pudieron marcar las notificaciones como leídas',
    arrived: 'Notificación nueva: {title}',
    unreadCount: {
      one: '{count} notificación sin leer',
      other: '{count} notificaciones sin leer',
    },
    settings: {
      title: 'Notificaciones del sistema',
      label: 'Mostrar notificaciones del sistema',
      description:
        'En este dispositivo, muestra las notificaciones nuevas fuera de {appName} mientras está en segundo plano.',
      denied:
        'Las notificaciones están bloqueadas para {appName}. Permítelas en los ajustes del navegador o del sistema e inténtalo de nuevo.',
      unsupported: 'Las notificaciones del sistema no están disponibles aquí.',
      requestFailed: 'No se permitieron las notificaciones',
    },
  },
  update: {
    ready: 'Hay una versión nueva lista',
    reload: 'Recargar',
  },
} as const satisfies Translation<Catalog['shell']>;
