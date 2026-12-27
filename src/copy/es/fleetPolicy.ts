/** Spanish: the `fleetPolicy` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const fleetPolicy = {
  title: 'Política de máquinas',
  intro:
    'Etiqueta una máquina, indica cuándo su persona está ausente y mira lo que cada máquina informó de sí misma. Un cambio se previsualiza primero: nada se mueve hasta que lo apliques.',
  regionLabel: 'Etiquetas, horarios y capacidades de las máquinas',
  errorTitle: 'No se pudo cargar la política de máquinas',
  empty: {
    title: 'No hay máquinas para las que fijar una política',
    description: 'Las máquinas aparecen aquí cuando se conectan.',
  },
  machine: {
    tags: 'Etiquetas',
    noTags: 'Sin etiquetas',
    edit: 'Editar política',
    editLabel: 'Editar la política de {machine}',
    offline: 'Sin conexión',
    asks: 'Cada acción pide permiso',
    kiosk: 'No recibe trabajo',
  },
  idle: {
    off: 'Recibe trabajo en cualquier momento',
    only: 'Solo mientras su persona está ausente ({minutes} min sin actividad, pantalla bloqueada o fuera de su horario)',
    away: 'Ausente ahora',
    present: 'En la máquina ahora',
    unknown: 'Sin informe (cuenta como en la máquina)',
  },
  capabilities: {
    none: 'Esta máquina aún no ha informado de qué es.',
    line: '{os} · {arch} · {cores} núcleos · {memory}',
    gpu: 'GPU: {gpus}',
    noGpu: 'Sin GPU informada',
  },
  rules: {
    title: 'Reglas de cambio',
    none: 'Ninguna etiqueta tiene una regla.',
    ask: '{tag}: cada acción pide permiso, sea cual sea el modo de la persona.',
    window: '{tag}: cambios solo {days}, de {from} a {to} ({zone}).',
    edit: 'Editar reglas',
    add: 'Añadir una regla',
    remove: 'Quitar la regla de {tag}',
    dialogTitle: 'Reglas de cambio',
    dialogDescription:
      'Una regla pertenece a una etiqueta. «Cada acción pide permiso» fuerza el modo de preguntar en las máquinas con la etiqueta; «Solo en una ventana» retiene el trabajo hasta que se abre la ventana.',
    tag: 'Etiqueta',
    requires: 'Regla',
    requiresAsk: 'Cada acción pide permiso',
    requiresWindow: 'Solo en una ventana',
    zone: 'Zona horaria',
    days: 'Días',
    from: 'Desde',
    to: 'Hasta',
    preview: 'Previsualizar',
    apply: 'Aplicar',
    saveFailed: 'No se pudieron guardar las reglas.',
  },
  dialog: {
    title: 'Política de {machine}',
    description:
      'Previsualizar muestra qué se movería y no aplica nada. Aplicar sigue desactivado hasta que la vista previa coincida con lo que fijaste.',
    knownTags: 'Etiquetas',
    newTag: 'Otra etiqueta',
    newTagHint: 'Palabras en minúsculas, letras, dígitos y guiones; como máximo 8 etiquetas.',
    addTag: 'Añadir etiqueta',
    kioskNote: 'Un quiosco nunca es destino: no recibe trabajo hasta que se quite esta etiqueta.',
    idleOnly: 'Recibir trabajo solo mientras su persona está ausente',
    idleMinutes: 'Ausente tras (minutos sin actividad)',
    preview: 'Previsualizar',
    apply: 'Aplicar',
    saveFailed: 'No se pudo guardar la política.',
    previewFailed: 'No se pudo previsualizar el cambio.',
  },
  dryRun: {
    title: 'Qué se movería',
    nothing: 'Nada se movería ni esperaría.',
    notApplied: 'No se ha aplicado nada.',
    running: {
      keepsRunning: '{job} en {machine} sigue en marcha; la máquina no recibe trabajo nuevo.',
      nowAsks: '{job} en {machine}: desde ahora cada acción pide permiso.',
      both: '{job} en {machine} sigue en marcha; desde ahora cada acción pide permiso.',
    },
    queued: {
      moves: '{job} iría a {to} en lugar de {from}.',
      waits: '{job} esperaría: {reason}',
      unblocked: '{job} podría empezar en {to}.',
    },
    anywhere: 'cualquier máquina',
  },
} as const satisfies Translation<Catalog['fleetPolicy']>;
