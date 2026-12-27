/** Spanish: the `mcpConnections` module of the English catalog, translated (same keys). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const mcpConnections = {
  settingsTitle: 'Conexiones de Claude Code',
  /** A name the person or the data gave (an organisation's, a connection's). */
  dataName: '{name}',
  intro:
    'Vincula Claude Code, u otro cliente MCP, con esta app. Actúa en tu nombre, solo en los proyectos que elijas. Siempre puede leer; solo cambia algo con un permiso que actives aquí.',
  endpointLabel: 'Dirección del servidor',
  endpointDescription: 'Da esta dirección al cliente, junto con el token de la conexión.',
  regionLabel: 'Conexiones de Claude Code',
  errorTitle: 'No se pudieron cargar tus conexiones',
  empty: {
    title: 'Aún no hay conexiones',
    description: 'Añade una y luego da su token a Claude Code. Una conexión nueva solo puede leer.',
  },
  add: 'Añadir una conexión',
  listLabel: 'Conexiones',
  clients: { claudeCode: 'Claude Code', claudeAi: 'claude.ai', other: 'Otro cliente MCP' },
  readOnly: 'Solo lectura',
  canChange: { one: 'Puede cambiar {count} cosa', other: 'Puede cambiar {count} cosas' },
  projects: { one: 'Solo {count} proyecto', other: 'Solo {count} proyectos' },
  allProjects: 'Todos sus proyectos',
  lastUsed: 'Usada por última vez',
  neverUsed: 'Aún sin usar',
  alwaysReadOnly:
    'Una conexión de claude.ai es siempre de solo lectura, para que una cuenta personal de Claude nunca cambie tu trabajo.',
  writesForbidden: 'Esta app no permite permisos de escritura: sus conexiones solo pueden leer.',
  scopes: {
    title: 'Qué puede cambiar {label}',
    description: 'Cada uno está desactivado hasta que lo actives, y activarlo te pide confirmar que eres tú.',
    projectsWrite: 'Cambiar proyectos',
    projectsWriteDescription: 'Renombrar un proyecto y fijar su comando de pruebas (esto último te pregunta antes).',
    sessions: 'Iniciar y dirigir sesiones de agentes',
    sessionsDescription: 'Separado de los cambios en proyectos. Ninguna herramienta lo usa todavía.',
    machines: 'Usar máquinas',
    machinesDescription:
      'Acceso directo y completo a los equipos de trabajo. Separado. Ninguna herramienta lo usa todavía.',
    memory: 'Escribir la memoria compartida',
    memoryDescription:
      'Recordar, corregir y olvidar notas, y actualizar los documentos del proyecto. La memoria de Claude Code se une a la de esta app.',
    groupTitle: 'Permisos de escritura',
  },
  revoke: 'Revocar',
  revokeConfirm: {
    title: '¿Revocar {label}?',
    description:
      'Su token deja de funcionar al instante. Habrá que vincular Claude Code otra vez para que llegue a esta app.',
    confirm: 'Revocar',
  },
  dialog: {
    title: 'Añadir una conexión',
    submit: 'Añadir',
    labelLabel: 'Nombre',
    labelPlaceholder: 'Claude Code en mi portátil',
    clientLabel: 'Cliente',
    labelRequired: 'Pon un nombre a la conexión.',
    projectsLabel: 'Proyectos a los que llega',
    projectsDescription: 'Solo ve estos proyectos de este ordenador, nada más.',
    projectsRequired: 'Elige al menos un proyecto.',
  },
  created: {
    title: 'Conexión añadida',
    token: 'Token de la conexión',
    command: 'Comando para añadirla a Claude Code',
    done: 'Listo',
    commandTemplate: "claude mcp add --transport http {name} {url} --header 'Authorization: Bearer {token}'",
  },
  policy: {
    title: 'Permisos de escritura en esta app',
    toggle: 'Prohibir los permisos de escritura',
    description: 'Si está activado, toda conexión a esta app solo puede leer aquí, y nadie puede concederle más.',
  },
  saveFailed: 'La conexión no se cambió',
} as const satisfies Translation<Catalog['mcpConnections']>;
