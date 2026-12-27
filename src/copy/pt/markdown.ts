/** Portuguese: the `markdown` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const markdown = {
  footnoteLabel: 'Notas de rodapé',
  footnoteBackLabel: 'Voltar à referência {n}',
  footnoteRef: '{n}',
  table: 'Tabela',
  diagram: 'Diagrama',
  task: {
    done: 'Concluída:',
    open: 'Não concluída:',
  },
  image: {
    load: 'Carregar imagem',
    loading: 'Carregando imagem',
    failed: 'Não foi possível carregar a imagem.',
    retry: 'Tentar novamente',
    source: 'Imagem de {host}',
    untitled: 'Imagem sem descrição',
  },
} as const satisfies Translation<Catalog['markdown']>;
