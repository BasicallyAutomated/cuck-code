/** Spanish: the `media` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const media = {
  generation: {
    variations: 'Imágenes de «{prompt}»',
    count: {
      one: '{count} imagen',
      other: '{count} imágenes',
    },
    meta: '{count} · {aspect}',
    kind: {
      generate: 'Generada',
      regenerate: 'Regenerada',
      upscale: 'Ampliada',
      inpaint: 'Editada',
      outpaint: 'Extendida',
      crop: 'Recortada',
    },
    aspect: {
      square: 'Cuadrada',
      landscape: 'Horizontal',
      portrait: 'Vertical',
      wide: 'Panorámica',
    },
    actions: 'Acciones de la imagen',
    upscale: 'Ampliar',
    edit: 'Editar',
    regenerate: 'Regenerar',
    download: 'Descargar',
    fileName: 'imagen-{id}.png',
    chooseFirst: 'Elige primero una imagen',
    loading: 'Cargando las imágenes',
    failed: 'No se pudieron cargar estas imágenes.',
    retry: 'Intentar de nuevo',
    working: {
      upscale: 'Ampliando…',
      regenerate: 'Creando imágenes nuevas…',
      edit: 'Editando…',
    },
    done: {
      upscale: 'La imagen ampliada está lista',
      regenerate: 'Las imágenes nuevas están listas',
      edit: 'La imagen editada está lista',
    },
    actionFailed: 'No funcionó',
    empty: {
      title: 'No quedan imágenes',
      description: 'Se eliminaron todas las imágenes de esta generación.',
    },
    derived: 'Creadas a partir de ella',
  },
  editor: {
    title: 'Editar la imagen',
    mode: 'Qué hacer',
    inpaint: 'Repintar',
    outpaint: 'Extender',
    crop: 'Recortar',
    mask: 'Máscara: pinta lo que quieres cambiar',
    prompt: 'Qué pintar',
    promptHint: 'Déjalo vacío para conservar el prompt original.',
    direction: 'En qué dirección',
    directions: {
      all: 'Todos los lados',
      left: 'Izquierda',
      right: 'Derecha',
      up: 'Arriba',
      down: 'Abajo',
    },
    shape: 'Forma',
    preview: 'La imagen, con el marco de recorte',
    apply: 'Aplicar',
    cancel: 'Cancelar',
    paintFirst: 'Pinta primero sobre la parte que quieres cambiar',
  },
  player: {
    video: 'Vídeo: {name}',
    audio: 'Audio: {name}',
    loading: 'Cargando {name}',
    failed: 'No se pudo reproducir {name}.',
    captions: 'Subtítulos',
  },
} as const satisfies Translation<Catalog['media']>;
