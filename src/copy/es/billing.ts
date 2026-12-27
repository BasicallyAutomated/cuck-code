/** Spanish: the `billing` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const billing = {
  meters: {
    messages: 'Mensajes',
    tokens: 'Tokens',
    storage: 'Almacenamiento',
    seats: 'Puestos',
  },
  entitlements: {
    attachments: 'Archivos en el chat',
    advancedModels: 'Modelos avanzados',
    sharedWorkspaces: 'Espacios de trabajo compartidos',
    prioritySupport: 'Soporte prioritario',
  },
  plans: {
    title: 'Planes',
    description: 'Elige el plan que más te convenga. Puedes cambiarlo en cualquier momento.',
    label: 'Planes',
    loading: 'planes',
    errorTitle: 'No se pudieron cargar los planes',
    empty: {
      title: 'No hay planes para elegir',
      description: 'Los planes no están disponibles ahora. Inténtalo más tarde.',
    },
    reason: {
      meter: 'Has alcanzado un límite de tu plan: {meter}. Un plan mayor lo amplía.',
      entitlement: '{feature} viene con un plan mayor.',
    },
    action: {
      current: 'Plan actual',
      upgrade: 'Mejorar a {plan}',
      downgrade: 'Cambiar a {plan}',
    },
    confirmDowngrade: {
      title: '¿Cambiar a {plan}?',
      description:
        'Tus límites pasan a ser los de {plan}. Lo que exceda de ellos se conserva, pero no podrás añadir más.',
      confirm: 'Cambiar de plan',
    },
    done: {
      changed: 'Ahora estás en {plan}',
      scheduled: 'Tu plan cambia a {plan} el {date}',
      checkout: 'Termina el pago en tu navegador',
      checkoutDescription: 'Tu plan cambia en cuanto se complete el pago.',
      returned: 'Pago recibido. Tu plan está actualizado.',
      cancelled: 'Pago cancelado. Tu plan no ha cambiado.',
    },
    failed: 'No se pudo cambiar el plan',
  },
  settings: {
    plan: {
      title: 'Plan y uso',
      description: 'Tu plan y cuánto has usado en este periodo.',
      loading: 'tu plan',
      errorTitle: 'No se pudo cargar tu plan',
      change: 'Cambiar de plan',
      renews: 'Se renueva el {date}',
      changes: 'Cambia a {plan} el {date}',
      usage: 'Uso',
      resets: 'Se restablece el {date}',
    },
    billing: {
      title: 'Facturación',
      description: 'El método de pago y las facturas. Los pagos los gestiona nuestro proveedor de pagos.',
      manage: 'Actualizar',
      add: 'Añadir un método de pago',
      invoices: 'Facturas',
      invoicesLoading: 'facturas',
      invoicesError: 'No se pudieron cargar las facturas',
      more: 'Mostrar facturas anteriores',
      portalFailed: 'No se pudo abrir el portal de facturación',
    },
  },
  limit: {
    warning: {
      title: '{meter}: casi en el límite de tu plan',
      description:
        '{usage} usado en este periodo. Cuando se agote, no podrás añadir más hasta que se restablezca o mejores tu plan.',
    },
    reached: {
      title: '{meter}: has alcanzado el límite de tu plan',
      description: '{usage} usado. Mejora tu plan para continuar ahora.',
      resets: '{usage} usado. Mejora tu plan para continuar ahora o espera hasta el {date}.',
    },
    upgrade: 'Mejorar',
    usage: '{meter} usado',
  },
  gate: {
    locked: '{feature} · Mejorar',
  },
} as const satisfies Translation<Catalog['billing']>;
