/** Spanish: the `workbench` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const workbench = {
  groups: {
    build: 'Crear',
    knowledge: 'Conocimiento',
    models: 'Modelos',
    evaluate: 'Evaluar y entrenar',
    orchestrate: 'Orquestar',
    observe: 'Observar',
    govern: 'Gobernar',
    developer: 'Desarrollo',
  },
  loading: 'Cargando esta sección',
  elsewhere: {
    title: 'Configura tu IA',
    description:
      'Tus asistentes, prompts, conocimiento y el resto de tu configuración de IA. Cada elemento se abre donde vive.',
    label: 'Dónde vive tu configuración de IA',
    inLab: 'En el Laboratorio',
    inSettings: 'En Ajustes',
    inAdmin: 'En la consola de administración',
    inTab: 'En su propia pestaña',
  },
} as const satisfies Translation<Catalog['workbench']>;
