/** Portuguese: the `media` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const media = {
  generation: {
    variations: 'Imagens de “{prompt}”',
    count: {
      one: '{count} imagem',
      other: '{count} imagens',
    },
    meta: '{count} · {aspect}',
    kind: {
      generate: 'Gerada',
      regenerate: 'Gerada novamente',
      upscale: 'Ampliada',
      inpaint: 'Editada',
      outpaint: 'Estendida',
      crop: 'Recortada',
    },
    aspect: {
      square: 'Quadrada',
      landscape: 'Paisagem',
      portrait: 'Retrato',
      wide: 'Panorâmica',
    },
    actions: 'Ações da imagem',
    upscale: 'Ampliar',
    edit: 'Editar',
    regenerate: 'Gerar novamente',
    download: 'Baixar',
    fileName: 'imagem-{id}.png',
    chooseFirst: 'Escolha uma imagem primeiro',
    loading: 'Carregando as imagens',
    failed: 'Não foi possível carregar estas imagens.',
    retry: 'Tentar novamente',
    working: {
      upscale: 'Ampliando…',
      regenerate: 'Criando novas imagens…',
      edit: 'Editando…',
    },
    done: {
      upscale: 'A imagem ampliada está pronta',
      regenerate: 'As novas imagens estão prontas',
      edit: 'A imagem editada está pronta',
    },
    actionFailed: 'Não funcionou',
    empty: {
      title: 'Não restam imagens',
      description: 'Todas as imagens desta geração foram excluídas.',
    },
    derived: 'Criadas a partir dela',
  },
  editor: {
    title: 'Editar a imagem',
    mode: 'O que fazer',
    inpaint: 'Repintar',
    outpaint: 'Estender',
    crop: 'Recortar',
    mask: 'Máscara: pinte o que quer alterar',
    prompt: 'O que pintar',
    promptHint: 'Deixe vazio para manter o prompt original.',
    direction: 'Em que direção',
    directions: {
      all: 'Todos os lados',
      left: 'Esquerda',
      right: 'Direita',
      up: 'Para cima',
      down: 'Para baixo',
    },
    shape: 'Forma',
    preview: 'A imagem, com a moldura de recorte',
    apply: 'Aplicar',
    cancel: 'Cancelar',
    paintFirst: 'Pinte primeiro sobre a parte que quer alterar',
  },
  player: {
    video: 'Vídeo: {name}',
    audio: 'Áudio: {name}',
    loading: 'Carregando {name}',
    failed: 'Não foi possível reproduzir {name}.',
    captions: 'Legendas',
  },
} as const satisfies Translation<Catalog['media']>;
