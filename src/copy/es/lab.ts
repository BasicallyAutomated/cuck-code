/** Spanish: the `lab` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const lab = {
  /** Lab › Models › Evaluations and Learned routing (A4b.10). */
  evaluations: {
    title: 'Evaluaciones',
    description:
      'Tareas estándar de programación y automatización, cada una con su comprobación, que se ejecutan cuando lo pides: para los modelos que entraron o cambiaron de lugar en las cadenas o en la escalera, o para todos. Guardar una cadena nunca las ejecuta por sí solo. Un modelo que puntúa por debajo de la puntuación de confianza queda retenido: el enrutador no lo usa hasta que lo aceptes.',
    regionLabel: 'Evaluaciones de modelos',
    errorTitle: 'No se pudieron cargar las evaluaciones',
    empty: {
      title: 'Todavía no se ha ejecutado ninguna evaluación',
      description:
        'El conjunto se ejecuta cuando evalúas los modelos que cambiaron de lugar en las cadenas o en la escalera, o cuando lo ejecutas tú.',
    },
    modelTitle: '{model} ({id})',
    suite: 'Conjunto {version}: {count} tareas',
    runAll: 'Ejecutar ahora',
    runQueued: 'Las evaluaciones están en cola',
    pending: {
      title: 'Modelos sin evaluar en su nuevo lugar: {count}',
      models: 'Cambiaron de lugar desde su última evaluación: {models}',
      estimate:
        'Evaluarlos ejecuta el conjunto con las claves de tus cuentas: hasta {calls} llamadas a modelos ({perModel} por modelo). Guardar una cadena nunca lo ejecuta por sí solo.',
      autoRun: 'Este servidor también lo ejecuta por sí solo cuando se guarda una cadena o la escalera.',
      run: 'Evaluar estos modelos',
      queued: 'Los modelos que cambiaron de lugar están en cola para evaluarse',
    },
    runFailed: 'Las evaluaciones no se pusieron en cola',
    accept: 'Aceptar',
    accepted: 'De nuevo de confianza: el enrutador puede usarlo',
    acceptFailed: 'El modelo no se aceptó',
    status: {
      trusted: 'De confianza',
      held: 'Retenido',
    },
    acceptedByPerson: 'Aceptado por una persona',
    heldNote: 'No se enruta hasta que una persona lo acepte',
    score: 'Puntuación {score}',
    baseline: 'Puntuación de confianza {score}',
    floor: 'Ningún modelo de confianza en su nivel: necesita {score}',
    runs: 'Ejecuciones recientes',
    runState: {
      running: 'En curso',
      done: 'Hecho',
      failed: 'Falló',
    },
    trigger: {
      chainChanged: 'Cambió una cadena',
      ladderChanged: 'Cambió la escalera',
      catalogueChanged: 'Cambió el modelo o el conjunto',
      newModel: 'Un modelo nuevo',
      manual: 'Ejecutada por una persona',
    },
    failedTasks: 'Fallaron: {tasks}',
    passed: '{passed} de {total} tareas superadas',
    learned: {
      title: 'Enrutamiento aprendido',
      description:
        'Cómo le ha ido a cada entrada de la escalera en cada tipo de tarea. Que pase el verificador o que una persona acepte el trabajo es un acierto; que falle el verificador o se deshaga, un fallo. Un tipo sin tareas todavía no tiene tasa.',
      regionLabel: 'Enrutamiento aprendido',
      errorTitle: 'No se pudo cargar el enrutamiento aprendido',
      empty: {
        title: 'Todavía no hay resultados',
        description: 'Las tasas aparecen cuando las tareas de la escalera se han comprobado, aceptado o deshecho.',
      },
      kindOn: 'Tareas {kind} con {model}',
      rate: '{rate} de {tasks} tareas',
      cost: '{cost} gastados',
      unpriced: '{count} sin precio',
      starts: 'Dónde empieza la próxima tarea',
      startsAt: '{kind}: empieza en {entry}',
      noStart: '{kind}: aún no hay pruebas suficientes, decide el enrutador',
      bar: 'Una entrada empieza un tipo de tarea cuando alcanza {threshold} en al menos {count} tareas.',
      held: 'Modelos retenidos, fuera de la escalera: {models}',
    },
  },
  navLabel: 'Secciones del Laboratorio',
  views: {
    traces: 'Trazas',
    experiments: 'Experimentos',
    evals: 'Evaluaciones',
    compare: 'Comparar',
    platform: 'Plataforma',
  },
  viewDescriptions: {
    traces: 'Latencia, errores y cada solicitud que atendió el asistente',
    experiments: 'Qué se está probando y hasta dónde se ha desplegado',
    evals: 'Conjuntos de pruebas para ejecutar antes de cambiar nada',
    compare: 'Una misma indicación, dos o tres modelos lado a lado',
    platform: 'Indicadores remotos, eventos de analítica y recorridos',
  },
  errorTitle: 'No se pudo cargar el Laboratorio',
  regions: {
    traces: 'Datos de trazas',
    experiments: 'Lista de experimentos',
    evals: 'Conjuntos de pruebas',
  },
  empty: {
    title: 'Aún no hay nada en el Laboratorio',
    description:
      'Las trazas, los experimentos y los conjuntos de pruebas se reunirán aquí cuando haya algo que investigar.',
  },
  summary: 'Actualizado {time}',
  none: {
    title: 'No hay nada en el Laboratorio',
    description: 'Las herramientas de IA de esta app están en otros lugares.',
  },
  denied: {
    title: 'El Laboratorio no está abierto para ti',
    description: 'El Laboratorio no está disponible en esta aplicación ahora mismo.',
  },
  accessErrorTitle: 'No se pudo comprobar tu acceso al Laboratorio',
  back: 'Todas las secciones del Laboratorio',
  investigate: {
    tracesTitle: 'Trazas recientes',
    tracesDescription: 'Cada solicitud que atendió el asistente, de la más reciente a la más antigua.',
    tracesTable: 'Lista de trazas',
    search: {
      label: 'Buscar trazas',
      placeholder: 'Busca solicitudes o modelos',
    },
    statusFilter: 'Estado',
    filter: {
      all: 'Todas',
      ok: 'Correctas',
      slow: 'Lentas',
      error: 'Errores',
    },
    shown: {
      one: '{count} traza',
      other: '{count} trazas',
    },
    columns: {
      request: 'Solicitud',
      model: 'Modelo',
      status: 'Estado',
      latency: 'Latencia',
      tokens: 'Tokens',
      started: 'Inicio',
    },
    status: {
      ok: 'Correcta',
      slow: 'Lenta',
      error: 'Error',
    },
    noMatch: {
      title: 'Ninguna traza coincide',
      description: 'Prueba con otra búsqueda u otro estado.',
    },
  },
  manage: {
    status: {
      draft: 'Borrador',
      running: 'En curso',
      paused: 'En pausa',
      complete: 'Completo',
    },
    serving: 'Tráfico atendido',
    rollout: 'Despliegue',
    owner: 'Responsable',
    updated: 'Actualizado',
    saveFailed: 'No se actualizó el experimento',
    empty: {
      title: 'Aún no hay experimentos',
      description: 'Los experimentos que configures aparecerán aquí.',
    },
  },
  test: {
    cases: {
      one: '{count} caso',
      other: '{count} casos',
    },
    run: 'Ejecutar el conjunto',
    neverRun: 'Aún sin ejecutar',
    lastRun: 'Última ejecución {time} · duró {duration}',
    passing: 'Superado',
    results: {
      passed: '{count} superados',
      failed: '{count} fallidos',
      skipped: '{count} omitidos',
    },
    showResults: 'Mostrar los resultados',
    hideResults: 'Ocultar los resultados',
    caseStatus: {
      passed: 'Superado',
      failed: 'Fallido',
      skipped: 'Omitido',
    },
    finished: '{suite} terminó: {passed} superados, {failed} fallidos',
    runFailed: 'No se pudo ejecutar el conjunto',
    empty: {
      title: 'Aún no hay conjuntos de pruebas',
      description: 'Los conjuntos de casos de prueba que añadas aparecerán aquí.',
    },
  },
  compare: {
    description:
      'Pregunta una vez y lee lado a lado las respuestas de dos o tres modelos. Nada de esto se guarda en tu historial.',
    formLabel: 'Comparación',
    prompt: {
      label: 'Indicación',
      placeholder: 'Pregunta algo para comparar las respuestas…',
      required: 'Escribe una indicación para comparar',
    },
    models: {
      label: 'Modelos',
      description: 'Elige dos o tres.',
      option: '{model}',
      unavailable: '{model} (no disponible)',
      count: 'Elige dos o tres modelos',
      regionLabel: 'Modelos que comparar',
      errorTitle: 'No se pudieron cargar los modelos',
      empty: {
        title: 'No hay modelos que comparar',
        description: 'Aquí aparecerán los modelos que puedes usar.',
      },
    },
    run: 'Comparar',
    stopAll: 'Detenerlo todo',
    reset: 'Comparación nueva',
    resultsLabel: 'Respuestas lado a lado',
    stop: 'Detener {model}',
    columnActions: 'Acciones de {model}',
    status: {
      starting: 'Iniciando',
      streaming: 'Escribiendo',
      done: 'Hecho',
      stopped: 'Detenido',
      error: 'Falló',
    },
    waiting: 'Esperando las primeras palabras…',
    stoppedEmpty: 'Se detuvo antes de responder.',
    tokens: {
      one: '{count} token',
      other: '{count} tokens',
    },
    took: 'Tardó {duration}',
    finished: 'Comparación terminada',
  },
} as const satisfies Translation<Catalog['lab']>;
