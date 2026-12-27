/** Spanish: the `bestOfN` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const bestOfN = {
  runs: 'Intentos en tareas difíciles',
  empty: {
    title: 'Todavía no hay intentos',
    description:
      'Una tarea marcada como difícil, o que falló una vez, puede resolverse con dos o tres agentes a la vez; sus intentos aparecen aquí.',
  },
  errorTitle: 'No se pudieron cargar los intentos',
  pickFailed: 'No se pudo elegir el intento',
  label: 'Intentos',
  regionLabel: 'Intentos en {task}',
  reason: { hard: 'Marcada como difícil', failed_attempt: 'Tras un intento fallido' },
  summary: '{count} intentos · {spent} de {cap}',
  attemptLabel: 'Intento {name}',
  branch: 'Rama {branch}',
  model: 'Modelo {model}',
  defaultModel: 'El modelo del proyecto',
  spent: 'Gastado {amount}',
  status: {
    working: 'Trabajando',
    verifying: 'En comprobación',
    passed: 'Aprobado',
    failed: 'Fallido',
    picked: 'Elegido',
    not_picked: 'No elegido',
    stopped: 'Detenido',
    capped: 'Detenido por el presupuesto',
  },
  verdict: {
    pending: 'Aún sin comprobar',
    passed: 'El verificador está de acuerdo',
    failed: 'El verificador no está de acuerdo',
  },
  recommended: 'Recomendado',
  pick: 'Elegir este intento',
  pickLabel: 'Elegir {name}',
  onlyVerified: 'Solo se puede elegir un intento con el que el verificador esté de acuerdo.',
  cleanup: 'Las demás ramas se conservan hasta {time} y luego se eliminan.',
  runStatus: {
    running: 'Los intentos están trabajando',
    awaiting_pick: 'Esperando una elección',
    picked: 'Un intento elegido',
    closed: 'Terminado',
  },
} as const satisfies Translation<Catalog['bestOfN']>;
