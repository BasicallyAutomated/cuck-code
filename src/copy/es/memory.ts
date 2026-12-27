/** Spanish: the `memory` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const memory = {
  notes: {
    errorTitle: 'No se pudieron cargar las notas',
    filters: 'Filtrar notas',
    search: 'Buscar',
    searchPlaceholder: 'Buscar en las notas',
    kind: 'Tipo',
    anyKind: 'Cualquier tipo',
    anchor: 'Se aplica a',
    anyAnchor: 'En cualquier parte',
    actions: 'Acciones de la nota',
    updated: 'Actualizada',
    actionFailed: 'Ese cambio no se guardó',
    confidence: '{percent}% de seguridad',
    edit: 'Editar la nota: {excerpt}',
    forget: 'Olvidar la nota: {excerpt}',
    publish: 'Publicar la nota: {excerpt}',
    reject: 'Rechazar la nota: {excerpt}',
    pin: 'Fijar la nota (tenerla siempre presente): {excerpt}',
    unpin: 'Dejar de fijar la nota: {excerpt}',
    pinned: 'Fijada',
    pinsOver: {
      title: 'Algunas notas fijadas no caben',
      description:
        '{over} de tus {pinned} notas fijadas superan el espacio que cada turno reserva a las notas fijadas, así que no se tienen presentes hasta que dejes de fijar o acortes otras. Las más antiguas van primero.',
    },
    profile: {
      title: 'Lo que el asistente sabe de esta máquina',
      none: 'Aún no hay nada escrito. Las notas guardadas sobre esta máquina se resumen aquí.',
    },
    history: 'Historial de la nota: {excerpt}',
    historyTitle: 'Historial de esta nota',
    noHistory: {
      title: 'Aún no hay cambios',
      description: 'Aquí aparecen las ediciones, correcciones y fusiones de esta nota.',
    },
    tabs: { notes: 'Notas', pinned: 'Fijadas', review: 'Pendientes de revisión', history: 'Sustituidas' },
    region: {
      mine: 'Mis recuerdos',
      project: 'Recuerdos del proyecto',
      machine: 'Recuerdos de la máquina',
      all: 'Todos los recuerdos',
    },
    list: {
      notes: 'Notas',
      pinned: 'Notas fijadas',
      review: 'Notas pendientes de revisión',
      history: 'Notas sustituidas',
    },
    empty: {
      pinned: {
        title: 'No hay nada fijado',
        description:
          'Fija una nota para que el asistente la tenga presente en cada conversación y sesión, sin esperar a que salga el tema.',
      },
      notes: {
        title: 'Aún no hay notas',
        description:
          'Mientras trabajas, aquí se guardan datos, preferencias y procedimientos útiles. Puedes editar u olvidar cualquiera de ellos.',
      },
      review: {
        title: 'No hay nada pendiente',
        description:
          'Las notas de las que el asistente no está seguro esperan aquí a que las publiques o las rechaces.',
      },
      history: {
        title: 'Nada sustituido',
        description: 'Cuando se corrige una nota, la anterior se conserva aquí.',
      },
    },
    kinds: { fact: 'Dato', preference: 'Preferencia', procedure: 'Procedimiento', tool: 'Herramienta' },
    anchors: { person: 'Persona', project: 'Proyecto', organization: 'Toda la app', machine: 'Máquina' },
    sources: {
      person: 'Lo dijo una persona',
      'tool-result': 'De un resultado de herramienta',
      file: 'De un archivo',
      'web-page': 'De una página web',
      model: 'Resumido por el asistente',
    },
    changes: {
      create: 'Creada',
      edit: 'Editada',
      recategorize: 'Movida',
      supersede: 'Sustituida por una nota más reciente',
      merge: 'Fusionada con un duplicado',
      publish: 'Publicada',
      forget: 'Olvidada',
      pin: 'Fijada',
      unpin: 'Ya no fijada',
    },
    actors: { person: 'Una persona', ai: 'El asistente', system: 'El sistema' },
    add: 'Añadir una nota',
    done: {
      create: 'Nota añadida',
      edit: 'Nota guardada',
      forget: 'Nota olvidada',
      publish: 'Nota publicada',
      reject: 'Nota rechazada',
      pin: 'Nota fijada',
      unpin: 'Nota ya no fijada',
    },
  },
  settings: { title: 'Memoria de la IA' },
  forgetConfirm: {
    title: '¿Olvidar esto?',
    description: 'No se volverá a usar. No se puede deshacer.',
    confirm: 'Olvidar',
  },
  dialog: {
    addTitle: 'Añadir una nota',
    add: 'Añadir',
    title: 'Editar la nota',
    textLabel: 'Qué recordar',
    textRequired: 'Escribe qué recordar',
    save: 'Guardar',
  },
} as const satisfies Translation<Catalog['memory']>;
