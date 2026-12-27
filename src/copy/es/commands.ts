/** Spanish: the `commands` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const commands = {
  help: {
    show: {
      title: {
        standard: 'Mostrar los comandos',
      },
      description: {
        standard: 'Muestra todos los comandos y las teclas que los acompañan',
      },
    },
  },
  session: {
    clear: {
      title: { cuck: 'Limpiar la conversación', standard: 'Limpiar la conversación' },
      description: {
        cuck: 'Empezar de cero en este chat: no se recuerda nada de antes; los mensajes anteriores quedan plegados',
        standard: 'Empezar de cero en este chat: no se recuerda nada de antes; los mensajes anteriores quedan plegados',
      },
    },
    compact: {
      title: {
        standard: 'Compactar la conversación',
      },
      description: {
        standard: 'Resume ahora los turnos antiguos; indica después qué conservar: [foco]',
      },
    },
    new: {
      title: {
        standard: 'Empezar una sesión nueva',
      },
      description: {
        standard: 'Empieza de cero con una sesión nueva en este proyecto',
      },
    },
    resume: {
      title: {
        standard: 'Reanudar una sesión anterior',
      },
      description: {
        standard: 'Muestra las sesiones de este proyecto o retoma una donde se quedó',
      },
    },
    watch: {
      title: {
        standard: 'Vista en directo',
      },
      description: {
        standard: 'Mira trabajar en directo una sesión en curso',
      },
    },
  },
  model: {
    select: {
      title: {
        standard: 'Elegir un modelo',
      },
      description: {
        standard: 'Muestra los modelos o cambia al que indiques',
      },
    },
    effort: {
      title: {
        standard: 'Definir el esfuerzo',
      },
      description: {
        standard: 'Muestra cuánto piensa el modelo o lo cambia (low, medium, high, max)',
      },
    },
  },
  mode: {
    select: {
      title: {
        standard: 'Definir el modo de permisos',
      },
      description: {
        standard: 'Muestra el modo de permisos o lo cambia (ask, acceptEdits, plan, bypass)',
      },
    },
  },
  run: {
    stop: {
      title: {
        standard: 'Detenerlo todo',
      },
      description: {
        standard: 'Detiene ahora mismo el turno en curso y todo lo que haya iniciado',
      },
    },
  },
  checkpoint: {
    manage: {
      title: {
        standard: 'Puntos de control',
      },
      description: {
        standard: 'Muestra los puntos de control, guarda uno o vuelve a uno',
      },
    },
  },
  memory: {
    remember: {
      title: {
        standard: 'Recordar esto',
      },
      description: {
        standard: 'Guarda lo que escribas a continuación como memoria para sesiones futuras',
      },
    },
  },
  agents: {
    list: {
      title: {
        standard: 'Subagentes',
      },
      description: {
        standard: 'Muestra los subagentes que ha iniciado el agente',
      },
    },
  },
  machines: {
    list: {
      title: {
        standard: 'Máquinas',
      },
      description: {
        standard: 'Muestra las máquinas de trabajo y lo ocupada que está cada una',
      },
    },
  },
  review: {
    run: {
      title: {
        standard: 'Revisar los cambios',
      },
      description: {
        standard: 'Pide al revisor que examine los cambios hechos hasta ahora',
      },
    },
  },
  project: {
    init: {
      title: {
        standard: 'Conocer el proyecto',
      },
      description: {
        standard:
          'Lee el proyecto y propone su resumen, mapa de módulos, glosario y comandos (añade refresh para actualizarlos)',
      },
    },
  },
  plan: {
    start: {
      title: {
        standard: 'Planificar antes de cambiar nada',
      },
      description: {
        standard: 'Pasa al modo plan: leer, preguntar y escribir un plan; nada cambia hasta que lo apruebes',
      },
    },
    close: {
      title: {
        standard: 'Cerrar el plan',
      },
      description: {
        standard:
          'Cierra el plan cuando esté hecho o pases a otra cosa (también /plan done); sus pasos abiertos quedan en él como pendientes',
      },
    },
  },
  loop: {
    run: {
      title: {
        standard: 'Repetir hasta que se cumpla',
      },
      description: {
        standard:
          'Repite una instrucción hasta que se cumpla una condición o se llegue a un número: [N times] [until <condición>:] <instrucción> (25 ejecuciones como máximo)',
      },
    },
  },
  prompt: {
    insert: {
      title: {
        standard: 'Insertar una instrucción guardada',
      },
      description: {
        standard: 'Pone una de tus instrucciones guardadas en el campo del mensaje: /prompt [título]',
      },
    },
  },
  auth: {
    login: {
      title: {
        standard: 'Iniciar sesión',
      },
      description: {
        standard: 'Inicia sesión en este dispositivo',
      },
    },
  },
  directory: {
    add: {
      title: { standard: 'Añadir una carpeta' },
      description: { standard: 'Muestra las carpetas de esta sesión o añade otra en la que el agente puede trabajar' },
    },
    change: {
      title: { standard: 'Cambiar el directorio de trabajo' },
      description: { standard: 'Muestra el directorio de trabajo o entra en una carpeta dentro de las de la sesión' },
    },
  },
  style: {
    select: {
      title: { standard: 'Elegir un estilo de salida' },
      description: {
        standard: 'Muestra los estilos de salida o cambia a uno (los tuyos van en la carpeta output-styles)',
      },
    },
  },
  side: {
    ask: {
      title: { standard: 'Hacer una pregunta aparte' },
      description: {
        standard: 'Pregunta algo aparte mientras sigue el trabajo; nunca entra en la conversación principal',
      },
    },
  },
  feedback: {
    send: {
      title: { standard: 'Escribir comentarios' },
      description: {
        standard: 'Guarda tus comentarios en un archivo de este equipo para que lo envíes; desde aquí no se envía nada',
      },
    },
  },
  release: {
    notes: {
      title: { standard: 'Notas de la versión' },
      description: { standard: 'Muestra qué cambió en las últimas versiones' },
    },
  },
  config: {
    edit: {
      title: {
        standard: 'Ajustes',
      },
      description: {
        standard: 'Muestra los ajustes o cambia uno',
      },
    },
  },
  app: {
    exit: {
      title: {
        standard: 'Salir',
      },
      description: {
        standard: 'Sale de la sesión',
      },
    },
  },
} as const satisfies Translation<Catalog['commands']>;
