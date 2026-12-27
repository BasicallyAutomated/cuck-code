/** Spanish: the `acceptance` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const acceptance = {
  verbatim: '{text}',
  label: 'Aceptación',
  title: 'Lista de aceptación',
  regionLabel: 'Los criterios de aceptación del proyecto, sus ejecuciones y los cambios propuestos',
  errorTitle: 'No se pudo cargar la lista de aceptación',
  empty: {
    title: 'Aún no hay lista de aceptación',
    description:
      'Agrega .cuck/acceptance.json al repositorio: los criterios que deben cumplirse cuando el trabajo esté hecho, cada uno con el comando que lo comprueba. El agente marca un criterio como cumplido solo al ejecutarlo.',
  },
  invalid: 'El archivo no es una lista de aceptación: {error}',
  summary: '{passing} de {total} criterios se cumplen',
  enforced: 'Solo cuenta una ejecución: un criterio marcado a mano, o con criterios cambiados, no cuenta.',
  notEnforced:
    'El archivo se toma tal como está escrito. Activa «lista de aceptación» en la configuración de calidad del proyecto para contar solo las ejecuciones.',
  commands: {
    init: 'Inicio: {command}',
    smoke: 'Prueba rápida: {command}',
    changed:
      'El comando de inicio o de prueba rápida del archivo difiere del aprobado; las sesiones ejecutan el aprobado.',
  },
  items: { title: 'Criterios' },
  state: {
    passing: 'Se cumple',
    failing: 'No se cumple',
    unverified: 'Sin verificar',
    unapproved: 'Sin aprobar',
    missing: 'Falta',
  },
  stateHint: {
    unverified: 'Marcado como cumplido en el archivo, sin ninguna ejecución que lo respalde.',
    unapproved: 'Sus criterios cambiaron sin que una persona los aprobara.',
    missing: 'Aprobado y luego quitado del archivo sin una tarjeta: cuenta como fallido.',
  },
  verify: {
    command: 'Se comprueba con {command}',
    check: 'Se comprueba con la verificación «{check}» de la definición de terminado',
  },
  run: {
    passed: 'La última ejecución pasó',
    failed: 'La última ejecución falló (salida {code})',
    unfinished: 'La última ejecución no terminó',
    never: 'Nunca se ejecutó',
    show: 'Mostrar la salida de la última ejecución de {id}',
    hide: 'Ocultar la salida de la última ejecución de {id}',
  },
  spec: {
    title: 'Especificación congelada',
    show: 'Mostrar la especificación',
    hide: 'Ocultar la especificación',
    changed: 'La especificación del repositorio cambió después de adoptarse; esta es la copia adoptada.',
  },
  proposals: {
    title: 'Cambios propuestos',
    none: 'No hay cambios en espera.',
    pending: 'Esperando tu respuesta',
    accepted: 'Aceptado',
    dropped: 'Descartado',
    add: 'Agregar {id}: {title}',
    change: 'Cambiar {id}: {title}',
    remove: 'Quitar {id}',
    init: 'Fijar el comando de inicio: {command}',
    smoke: 'Fijar la prueba rápida: {command}',
    initNone: 'Quitar el comando de inicio',
    smokeNone: 'Quitar la prueba rápida',
    accept: 'Aceptar',
    drop: 'Descartar',
    readOnly: 'Puedes leer este proyecto pero no cambiar su lista.',
    failed: 'No se pudo responder a la propuesta',
  },
} as const satisfies Translation<Catalog['acceptance']>;
