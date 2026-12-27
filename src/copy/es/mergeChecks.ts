/** Spanish copy for the Merge checks panel (src/copy/en/mergeChecks.ts). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const mergeChecks = {
  title: 'Comprobaciones de fusión',
  intro:
    'Qué ejecutó cada fusión en la rama de integración, qué omitió y por qué. La puerta completa se ejecuta una vez por oleada.',
  regionLabel: 'Comprobaciones elegidas por fusión',
  errorTitle: 'No se pudieron cargar las comprobaciones de fusión',
  unavailable: 'Esta app aún no registra las comprobaciones de fusión.',
  empty: {
    title: 'Aún no hay fusiones',
    description: 'Las comprobaciones de cada fusión aparecen aquí cuando pasa por la puerta.',
  },
  merge: '{title}',
  meta: '{rev} desde {base} · {files} cambiados · {time}',
  ran: 'Ejecutadas {count}',
  skipped: 'Omitidas {count}',
  run: 'Se ejecuta',
  skip: 'Omitida',
  scope: 'Alcance: {scope}',
  showSkipped: 'Mostrar las omitidas',
  hideSkipped: 'Ocultar las omitidas',
  waveOnly: 'Solo en la puerta de oleada: {checks}',
  outsideGate: 'También pendientes, en trabajos propios: {checks}',
} as const satisfies Translation<Catalog['mergeChecks']>;
