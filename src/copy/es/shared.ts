/** Spanish: the `shared` module of the English catalog. */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const shared = {
  regionLabel: 'Mensajes compartidos',
  errorTitle: 'No se pudo abrir este chat compartido',
  title: '{title}',
  empty: {
    title: 'Abre un enlace compartido',
    description: 'Un chat compartido se abre aquí desde su enlace.',
  },
  gone: {
    title: 'Este enlace no funciona',
    description: 'Nunca se creó, o su dueño dejó de compartir el chat. Pídele un enlace nuevo.',
  },
  forbidden: {
    title: 'No puedes abrir este enlace',
    description: 'Su dueño lo compartió solo con su organización.',
  },
  noMessages: {
    title: 'Sin mensajes',
    description: 'El chat estaba vacío cuando se compartió.',
  },
  byline: 'Compartido por {name} · a fecha de {date}',
  viewOnly: 'Solo lectura: los mensajes posteriores no se muestran y aquí no se puede cambiar nada.',
  messagesLabel: 'Mensajes de {title}',
  you: 'Persona',
  assistant: '{appName}',
} as const satisfies Translation<Catalog['shared']>;
