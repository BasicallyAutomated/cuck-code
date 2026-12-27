/** Portuguese for `{command} tree inputs` (devices D7–D8). Command names, flags and `{placeholders}` stay as they are. */
import type { TreeInputsCopy } from './index.ts';

export const treeInputsPt: TreeInputsCopy = {
  usage:
    'uso: {command} tree inputs list | {command} tree inputs set <id-do-projeto> <pasta-de-origem> [--input <caminho>] | {command} tree inputs unset <id-do-projeto> [--input <caminho>]',
  none: 'Nenhuma origem de entradas locais está definida neste dispositivo.',
  project: '{project}: {root}',
  projectNoRoot: '{project}: (nenhuma pasta para o projeto inteiro)',
  input: '  {input} ← {source}',
  set: 'As entradas locais de {project} agora vêm de {source} neste dispositivo.',
  setInput: '{input} de {project} agora vem de {source} neste dispositivo.',
  unset: 'As entradas locais de {project} não estão mais definidas neste dispositivo.',
  unsetInput: '{input} de {project} não está mais definida neste dispositivo.',
  notFolder: '{source} não é uma pasta nem um arquivo neste dispositivo.',
  badInput: '{input} não é um caminho dentro de um repositório (relativo, sem "..", nunca .git).',
  badProject: '{project} não é um id de projeto.',
};
