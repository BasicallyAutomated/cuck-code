/** Spanish: the `attention` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const attention = {
  regionLabel: 'Bandeja de atención',
  briefRegionLabel: 'Resumen matutino',
  errorTitle: 'No se pudo leer la bandeja',
  views: {
    label: 'Mostrar',
    inbox: 'Bandeja',
    brief: 'Resumen matutino',
  },
  inbox: {
    listLabel: 'Lo que espera por ti',
    summary: {
      one: '{count} cosa espera por ti',
      other: '{count} cosas esperan por ti',
      unread: { one: '{count} sin leer', other: '{count} sin leer' },
    },
    markAllRead: 'Marcar todo como leído',
    open: 'Abrir',
    dismiss: 'Descartar',
    answer: 'Responder las preguntas',
    hideAnswers: 'Ocultar las preguntas',
    urgent: 'Urgente',
    unread: 'Sin leer',
    empty: {
      title: 'Nada espera por ti',
      description: 'Aquí aparecen las aprobaciones, las preguntas de los agentes y el trabajo terminado o fallido.',
    },
  },
  kinds: {
    permission: 'Aprobación',
    question_batch: 'Preguntas',
    review: 'Terminado',
    parked: 'En espera',
    supervisor: 'Requiere atención',
    spend_tripwire: 'Gasto en pausa',
    canary: 'Posible fuga',
  },
  batch: {
    heading: 'Preguntas del agente',
    errorTitle: 'No se pudieron leer las preguntas',
    assumed: 'Supuesto',
    blocking: 'El agente espera esta respuesta',
    optionsLabel: 'Elige una respuesta',
    textLabel: 'O escribe tu propia respuesta',
    submit: 'Enviar respuesta',
    answered: 'Respondida',
    dismissed: 'Omitida',
    keptAssumption: 'Tu respuesta coincide con el supuesto: no hay nada que rehacer.',
    overturned: 'Tarea de seguimiento creada: {title}',
    open: { one: '{count} pregunta abierta', other: '{count} preguntas abiertas' },
  },
  brief: {
    errorTitle: 'No se pudo leer el resumen',
    heading: 'Resumen del {day}',
    window: 'Del {from} al {to}',
    empty: {
      title: 'Aún no hay resumen',
      description: 'Tu primer resumen se hace a tu hora de la mañana, una vez que hayas usado una sesión de código.',
    },
    quiet: {
      title: 'Una noche tranquila',
      description: 'Nada terminó, nada falló, nada espera por ti y no se gastó nada.',
    },
    finished: 'Terminado',
    failed: 'Fallido',
    waiting: 'Esperando por ti',
    none: 'Ninguno',
    cost: {
      title: 'Lo que costó',
      line: '{usd} en {calls} llamadas al modelo',
      unpriced: {
        one: '{count} llamada no tenía precio y no está en el total',
        other: '{count} llamadas no tenían precio y no están en el total',
      },
    },
    settings: {
      title: 'Ajustes del resumen',
      enabled: 'Hazme un resumen cada mañana',
      hour: 'Hora de la mañana (0 a 23)',
      timeZone: 'Zona horaria',
      timeZoneDescription: 'Un nombre como America/Chicago.',
      save: 'Guardar ajustes',
    },
  },
  errors: {
    read: 'No se pudo marcar como leído',
    dismiss: 'No se pudo descartar',
    answer: 'No se pudo enviar tu respuesta',
    preferences: 'No se pudieron guardar los ajustes',
  },
  notifications: {
    item: 'Cosas que esperan por ti',
    brief: 'Resumen matutino',
  },
} as const satisfies Translation<Catalog['attention']>;
