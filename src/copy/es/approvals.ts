/** Spanish: the `approvals` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const approvals = {
  inbox: {
    label: 'Aprobaciones',
    open: 'Abrir las aprobaciones',
  },
  settings: {
    title: 'Aprobaciones',
    regionLabel: 'Ajustes de aprobaciones',
    errorTitle: 'No se pudieron cargar los ajustes de aprobaciones',
    policies: {
      title: 'Políticas de confianza',
      description:
        'Cuánto puede hacer cada modelo, agente o herramienta sin preguntar. Tus propias políticas prevalecen sobre las predeterminadas de la app.',
      org: 'Predeterminada de la app: {name}',
      user: 'Tuya: {name}',
      everyone: 'Todos',
      saved: 'Política de confianza guardada',
      failed: 'No se pudo guardar la política de confianza',
      save: 'Guardar',
      reset: 'Deshacer cambios',
      readOnly: 'Solo quien es dueño de la app puede cambiar estas políticas.',
    },
    modes: {
      title: 'Modos de permisos de programación',
      description: 'El modo de permisos de una sesión de programación también es un nivel de confianza:',
      row: '{mode}: {level}',
    },
    routing: {
      title: 'Enrutamiento',
      description: 'Quién decide cuando tú no puedes y qué pasa cuando nadie responde.',
      saved: 'Enrutamiento guardado',
      failed: 'No se pudo guardar el enrutamiento',
    },
  },
  notifications: {
    request: 'Solicitudes de aprobación',
  },
  regionLabel: 'Solicitudes de aprobación',
  errorTitle: 'No se pudieron cargar las aprobaciones',
  empty: {
    title: 'No hay nada esperándote',
    description:
      'Cuando un agente, una automatización o un plugin pregunta antes de actuar, la solicitud aparece aquí.',
  },
  emptyHistory: {
    title: 'Aún no hay decisiones',
    description: 'Aquí aparecen las solicitudes que tú o tu equipo aprobasteis, rechazasteis o dejasteis caducar.',
  },
  noMatch: {
    title: 'Ninguna solicitud coincide con estos filtros',
    clear: 'Borrar filtros',
  },
  summary: {
    pending: {
      one: '{count} en espera',
      other: '{count} en espera',
    },
    mine: {
      one: '{count} asignada a ti',
      other: '{count} asignadas a ti',
    },
    high: {
      one: '{count} de alto riesgo',
      other: '{count} de alto riesgo',
    },
  },
  view: {
    label: 'Mostrar',
    pending: 'En espera',
    history: 'Historial',
  },
  filters: {
    button: 'Filtrar',
    buttonCount: 'Filtrar · {count}',
    label: 'Filtros',
    any: 'Cualquiera',
    value: '{value}',
    source: 'Origen',
    requester: 'Agente o modelo',
    tool: 'Herramienta',
    risk: 'Riesgo',
    age: 'Antigüedad',
    ages: {
      any: 'Cualquier momento',
      hour: 'Última hora',
      day: 'Últimas 24 horas',
      week: 'Últimos 7 días',
    },
    assignee: 'Asignada a',
    assignees: {
      me: 'Yo',
      anyone: 'Cualquiera',
    },
    group: 'Agrupar por ejecución',
    clear: 'Borrar filtros',
  },
  list: {
    label: 'Solicitudes',
    noRun: 'No forma parte de una ejecución',
    run: 'Ejecución: {title}',
  },
  detail: {
    label: 'Solicitud',
    choose: 'Elige una solicitud para leerla aquí. Teclas: J y K se mueven, A aprueba, R rechaza.',
    position: 'Solicitud {index} de {total}',
    previous: 'Solicitud anterior',
    next: 'Solicitud siguiente',
    back: 'Todas las solicitudes',
    chat: 'Abrir la conversación',
    missing: 'Esta solicitud ya no está en la lista.',
  },
  bulk: {
    approved: {
      one: '{count} solicitud aprobada',
      other: '{count} solicitudes aprobadas',
    },
    rejected: {
      one: '{count} solicitud rechazada',
      other: '{count} solicitudes rechazadas',
    },
    refused: {
      one: 'No se pudo decidir {count} solicitud',
      other: 'No se pudo decidir {count} solicitudes',
    },
    failed: 'No se pudieron enviar las decisiones',
  },
  shortcuts: {
    next: 'Solicitud siguiente',
    previous: 'Solicitud anterior',
    approve: 'Aprobar la solicitud',
    reject: 'Rechazar la solicitud',
    edit: 'Editar antes de aprobar',
    comment: 'Escribir un comentario',
    select: 'Seleccionar la solicitud',
  },
} as const satisfies Translation<Catalog['approvals']>;
