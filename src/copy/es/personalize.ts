/** Spanish: the `personalize` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const personalize = {
  themes: {
    label: 'Tema',
    description: 'Cada tema tiene versión clara y oscura. Tu elección de arriba decide cuál ves.',
    names: {
      default: '{appName}',
      dusk: 'Crepúsculo',
      highContrast: 'Alto contraste',
    },
    descriptions: {
      default: 'Los colores con los que se creó {appName}.',
      dusk: 'Una luz más cálida y suave.',
      highContrast: 'Tintas y bordes más marcados y un anillo de foco más grueso.',
    },
  },
  namingStyle: {
    label: 'Estilo de nombres',
    description:
      'Las palabras que {appName} usa para sus propias cosas. Los dos nombres de cada comando siempre funcionan.',
    cuck: 'Cuck',
    standard: 'Estándar',
    preview: 'Verás {agent}, {subagents} y {killSwitch}.',
    languageOnly: 'Este idioma solo tiene palabras sencillas, así que muestra Estándar.',
  },
  accessibility: {
    title: 'Accesibilidad',
    description: 'Haz que {appName} sea más fácil de ver, leer y usar. Los cambios se ven al instante.',
    motion: {
      label: 'Reducir el movimiento',
      description: 'Detiene las animaciones de deslizamiento y las que se repiten.',
      system: 'Sistema',
      reduce: 'Reducir',
      full: 'Completo',
      systemReduces: 'Tu dispositivo pide menos movimiento, así que se reduce.',
      systemPlays: 'Tu dispositivo no pide menos movimiento.',
    },
    contrast: {
      label: 'Alto contraste',
      description: 'Texto y bordes más oscuros sobre fondos más claros (al revés en modo oscuro), en todos los temas.',
      system: 'Sistema',
      more: 'Activado',
      standard: 'Desactivado',
      systemMore: 'Tu dispositivo pide más contraste, así que está activado.',
      systemStandard: 'Tu dispositivo no pide más contraste.',
    },
    textSize: {
      label: 'Tamaño del texto',
      description: 'Las páginas se reorganizan para adaptarse, además del tamaño de texto de tu navegador.',
      steps: {
        default: 'Predeterminado',
        large: 'Grande',
        larger: 'Más grande',
        largest: 'El más grande',
      },
    },
    font: {
      label: 'Fuente de lectura',
      description: 'Una tipografía diseñada para distinguir fácilmente las letras parecidas. Se descarga al activarla.',
    },
    underlineLinks: {
      label: 'Subrayar los enlaces',
      description: 'Todos los enlaces llevan una línea clara debajo, para que nunca dependan del color.',
    },
    focusEmphasis: {
      label: 'Anillo de foco más marcado',
      description: 'Un contorno más grueso alrededor de lo que tenga el teclado.',
    },
  },
  sync: {
    failed: 'Tus preferencias de pantalla no se guardaron en tu cuenta',
    failedDescription:
      'Siguen aplicándose en este dispositivo. Lo intentaremos de nuevo la próxima vez que cambies una.',
  },
} as const satisfies Translation<Catalog['personalize']>;
