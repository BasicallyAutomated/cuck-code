/** Spanish: the `integrations` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const integrations = {
  commands: {
    browse: 'Explorar integraciones',
    browseKeywords: 'integraciones apps conectar instalar directorio',
    plugins: 'Gestionar plugins',
    pluginsKeywords: 'plugins extensiones complementos',
  },
  data: '{value}',
  viewsLabel: 'Integraciones',
  loadingView: 'Cargando…',
  none: {
    title: 'Las integraciones están desactivadas',
    description: 'Esta app no ofrece integraciones ni plugins.',
  },
  views: {
    directory: 'Directorio',
    plugins: 'Plugins',
  },
  common: {
    actions: 'Acciones de {name}',
    details: 'Abrir detalles',
    install: 'Instalar',
    configure: 'Ajustes',
    uninstall: 'Desinstalar',
    installed: 'Instalada',
    needsAttention: 'Requiere atención',
    kind: {
      service: 'Integración',
      plugin: 'Plugin',
    },
    saveFailed: 'No se guardó el cambio',
    installFailed: 'No se pudo instalar',
    uninstallFailed: 'No se pudo quitar',
  },
  categories: {
    all: 'Todas las categorías',
    communication: 'Comunicación',
    productivity: 'Productividad',
    developer: 'Herramientas para desarrolladores',
    files: 'Archivos',
    sales: 'Ventas',
    analytics: 'Analítica',
  },
  directory: {
    regionLabel: 'Directorio de integraciones',
    listLabel: 'Integraciones',
    errorTitle: 'No se pudo cargar el directorio',
    filters: 'Filtrar integraciones',
    search: 'Buscar integraciones',
    searchPlaceholder: 'Busca por nombre o editor',
    category: 'Categoría',
    show: 'Mostrar',
    showAll: 'Todas',
    showInstalled: 'Instaladas',
    count: {
      one: '{count} integración',
      other: '{count} integraciones',
    },
    empty: {
      title: 'Ninguna integración coincide',
      description: 'Prueba con otras palabras u otra categoría.',
    },
  },
  sheet: {
    regionLabel: 'Detalles de la integración',
    errorTitle: 'No se pudo cargar esta integración',
    about: 'Acerca de',
    access: 'Lo que puede hacer',
    accessGranted: 'Lo que permitiste',
    settings: 'Ajustes',
    noSettings: 'No tiene ajustes.',
    installedOn: 'Instalada',
  },
  consent: {
    notes: {
      remove: 'Puedes quitarla en cualquier momento en Integraciones.',
      service: 'Actúa a través de la API solo con estos permisos. Nunca ve tu contraseña.',
      plugin: 'Se ejecuta en un entorno aislado: no puede ver tu contraseña, tus otros datos ni el resto de la app.',
      unverified: 'No hemos comprobado a este editor. Instálala solo si confías en él.',
    },
    allow: 'Permitir e instalar',
  },
  configure: {
    title: 'Ajustes de {name}',
    submit: 'Guardar',
    required: 'Rellena {field}.',
  },
  uninstallConfirm: {
    title: '¿Desinstalar {name}?',
    description: 'Pierde el acceso de inmediato y se eliminan sus ajustes.',
    confirm: 'Desinstalar',
  },
  installedToast: 'Se instaló {name}',
  uninstalled: 'Se desinstaló {name}',
  saved: 'Se guardó {name}',
  plugins: {
    regionLabel: 'Plugins instalados',
    listLabel: 'Tus plugins',
    errorTitle: 'No se pudieron cargar tus plugins',
    intro:
      'Los plugins añaden comandos, paneles y acciones en los mensajes. Cada uno se ejecuta en un entorno aislado solo con el acceso que indica.',
    empty: {
      title: 'No hay plugins instalados',
      description: 'Instala uno desde el directorio.',
    },
    enabled: 'Activado',
    enabledDescription: 'Desactivado: sus comandos, paneles y acciones desaparecen hasta que lo vuelvas a activar.',
    version: 'Versión {version}',
    unavailable: 'Los plugins no pueden ejecutarse en esta versión de la app.',
    dev: {
      title: 'Modo de desarrollo',
      description:
        'Prueba un plugin antes de publicarlo: elige su manifiesto (JSON) y su paquete (JS). Se ejecuta solo aquí, hasta que recargues.',
      choose: 'Manifiesto y paquete',
      loaded: 'Se cargó {name} en modo de desarrollo',
      remove: 'Descargar',
      badge: 'Dev',
      missing: 'Elige un manifest.json y un archivo .js de paquete.',
      tooBig: 'El paquete pesa más de 200 KB.',
      invalid: {
        one: 'El manifiesto tiene {count} problema',
        other: 'El manifiesto tiene {count} problemas',
      },
    },
  },
} as const satisfies Translation<Catalog['integrations']>;
