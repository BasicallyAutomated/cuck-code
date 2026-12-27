/** Spanish: the `codeReview` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const codeReview = {
  title: 'Hallazgos del revisor',
  intro:
    'Un segundo modelo leyó solo la tarea y el diff, nunca la conversación del agente, y cada hallazgo tuvo que resistir un intento de refutarlo. Confirma lo que es real y descarta lo que no: los descartes bajan su precisión aquí y, por debajo del {floor}%, solo devuelve sus hallazgos más graves.',
  regionLabel: 'Lo que el revisor encontró en este proyecto',
  errorTitle: 'No se pudieron cargar los hallazgos del revisor',
  loading: 'Cargando los hallazgos…',
  empty: {
    title: 'Aún no se ha revisado nada',
    description:
      'El revisor se ejecuta al final de un turno que cambió archivos, mientras su interruptor esté activado en este proyecto. Sus hallazgos aparecen aquí.',
  },
  precision: {
    known: 'Precisión aquí: {percent}% de los últimos {decided} decididos',
    unknown: 'Precisión aún desconocida: {decided} de {min} hallazgos decididos',
    threshold: {
      low: 'Devuelve hallazgos de cualquier gravedad.',
      medium: 'Su precisión está por debajo del mínimo: solo devuelve hallazgos de gravedad media y alta.',
      high: 'Su precisión es baja: solo devuelve hallazgos de gravedad alta.',
    },
  },
  show: {
    label: 'Mostrar',
    open: 'Para ti',
    all: 'Todos',
  },
  noneOpen: 'Nada espera tu decisión.',
  where: '{path}:{line}',
  severity: {
    high: 'Alta',
    medium: 'Media',
    low: 'Baja',
  },
  fate: {
    returned: 'Devuelto',
    repeated: 'Sigue ahí',
    refuted: 'Refutado',
    unanchored: 'Fuera del cambio',
    belowThreshold: 'Por debajo del umbral',
    capped: 'Sin comprobar (por encima del límite)',
  },
  decision: {
    confirmed: 'Confirmado',
    dismissed: 'Descartado',
  },
  reason: 'Por qué: {reason}',
  model: 'Revisado por {model}',
  coderNote: 'El agente dijo: {note}',
  lastRun: {
    truncated:
      'La última revisión leyó solo una parte del cambio: el diff se recortó para que cupiera, así que su resultado es parcial.',
    noDiff: 'La última revisión no tuvo diff que leer: el turno cambió archivos, pero nada difiere de donde empezó.',
  },
  confirm: 'Confirmar',
  dismiss: 'Descartar',
  confirmLabel: 'Confirmar el hallazgo en {where}',
  dismissLabel: 'Descartar el hallazgo en {where}',
  decided: 'Decisión guardada',
  decideFailed: 'La decisión no se guardó',
} as const satisfies Translation<Catalog['codeReview']>;
