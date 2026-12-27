/** Spanish: the `lifecycle` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const lifecycle = {
  status: {
    updateRequired: {
      title: 'Actualiza {appName} para continuar',
      description: 'Esta versión ({version}) ya no es compatible. Instala la última versión para seguir.',
      action: 'Obtener la actualización',
      retry: 'Comprobar de nuevo',
    },
    maintenance: {
      title: 'En mantenimiento',
      description: '{appName} se está actualizando. Puede que algunas cosas no funcionen hasta que termine.',
      descriptionUntil:
        '{appName} se está actualizando. Puede que algunas cosas no funcionen hasta que termine, hacia las {time}.',
    },
    degraded: {
      title: 'Algunas cosas van lentas ahora mismo',
      description: 'Lo estamos investigando. Tu trabajo está a salvo.',
    },
    details: 'Página de estado',
  },
  update: {
    ready: 'La versión {version} está lista',
    restart: 'Reiniciar',
    settings: {
      title: 'Actualizaciones',
      channel: 'Canal de actualizaciones',
      channelDescription: 'Beta recibe las versiones nuevas primero. Pueden ser menos estables.',
      stable: 'Estable',
      beta: 'Beta',
      notHere: 'Esta versión de {appName} se actualiza por ti.',
    },
  },
} as const satisfies Translation<Catalog['lifecycle']>;
