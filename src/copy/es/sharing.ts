/** Spanish: the `sharing` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const sharing = {
  action: 'Compartir',
  title: 'Compartir «{title}»',
  description:
    'Quien tenga el enlace verá la conversación tal como está ahora; los mensajes posteriores siguen siendo privados.',
  access: {
    label: 'Lo que pueden hacer quienes tengan el enlace',
    view: 'Ver',
    viewHint: 'Leer la conversación tal como está ahora.',
    continue: 'Ver y continuar',
    continueHint: 'También continuarla como copia propia.',
  },
  visibility: {
    label: 'Quién puede abrir el enlace',
    org: 'Personas de {org}',
    orgPlain: 'Personas con acceso a esta app',
    anyone: 'Cualquiera que tenga el enlace',
    anyoneOff: 'Esta app solo permite compartir dentro de ella.',
  },
  meta: {
    snapshot: 'Instantánea del {date}',
    views: {
      one: '{count} vista',
      other: '{count} vistas',
    },
  },
  shared: 'Enlace creado y copiado',
  updated: 'Enlace actualizado',
  revoked: 'Se dejó de compartir. El enlace ya no funciona.',
  failed: 'No se pudo cambiar el uso compartido',
} as const satisfies Translation<Catalog['sharing']>;
