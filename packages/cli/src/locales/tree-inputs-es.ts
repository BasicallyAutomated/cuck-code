/** Spanish for `{command} tree inputs` (devices D7–D8). Command names, flags and `{placeholders}` stay as they are. */
import type { TreeInputsCopy } from './index.ts';

export const treeInputsEs: TreeInputsCopy = {
  usage:
    'uso: {command} tree inputs list | {command} tree inputs set <id-del-proyecto> <carpeta-de-origen> [--input <ruta>] | {command} tree inputs unset <id-del-proyecto> [--input <ruta>]',
  none: 'No hay orígenes de entradas locales configurados en este dispositivo.',
  project: '{project}: {root}',
  projectNoRoot: '{project}: (ninguna carpeta para todo el proyecto)',
  input: '  {input} ← {source}',
  set: 'Las entradas locales de {project} ahora vienen de {source} en este dispositivo.',
  setInput: '{input} de {project} ahora viene de {source} en este dispositivo.',
  unset: 'Las entradas locales de {project} ya no están configuradas en este dispositivo.',
  unsetInput: '{input} de {project} ya no está configurada en este dispositivo.',
  notFolder: '{source} no es una carpeta ni un archivo de este dispositivo.',
  badInput: '{input} no es una ruta dentro de un repositorio (relativa, sin "..", nunca .git).',
  badProject: '{project} no es un id de proyecto.',
};
