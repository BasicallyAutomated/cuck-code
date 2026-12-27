/** Spanish: the `markdown` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const markdown = {
  footnoteLabel: 'Notas al pie',
  footnoteBackLabel: 'Volver a la referencia {n}',
  footnoteRef: '{n}',
  table: 'Tabla',
  diagram: 'Diagrama',
  task: {
    done: 'Completada:',
    open: 'Sin completar:',
  },
  image: {
    load: 'Cargar imagen',
    loading: 'Cargando imagen',
    failed: 'No se pudo cargar la imagen.',
    retry: 'Intentar de nuevo',
    source: 'Imagen de {host}',
    untitled: 'Imagen sin descripción',
  },
} as const satisfies Translation<Catalog['markdown']>;
