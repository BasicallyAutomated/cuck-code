/** Spanish for `{command} tree` (devices D8). Command names, flags and `{placeholders}` stay as they are. */
import type { TreeCopy } from './index.ts';

export const treeEs: TreeCopy = {
  usage:
    'uso: {command} tree list [--device <id|hub>] | {command} tree get <árbol> | {command} tree sync <árbol> [--no-fast-forward] | {command} tree push <árbol> [--wip] | {command} tree wipe <árbol> | --device <id|hub> | --all [--save | --discard]   (todos: [--project <id>] [--server <url>] [--json])',
  line: '{id}  {device}  {branch}  {status}  adelante {ahead} atrás {behind}  sin confirmar {dirty}  {head}  {path}',
  offline: '(desconectado)',
  device:
    'Dispositivo {name}: {queued} borrados esperan a que se conecte; {hidden} árboles de proyectos que no puedes ver.',
  canonical: 'Repositorio canónico: {path} ({branch} en {head}); nunca se borra desde aquí.',
  none: 'No hay árboles de trabajo.',
  noProject:
    'Esta carpeta no está vinculada a ningún proyecto en ese servidor: indica --project <id> (o ejecuta {command} una vez en la carpeta).',
  noSuchTree: 'Ningún árbol de trabajo de este proyecto empieza por {tree}.',
  ambiguous: 'Más de un árbol de trabajo empieza por {tree}: da más caracteres de su id.',
  synced: 'Se trajeron {fetched} commits de la rama canónica; la rama: {held}.',
  moved: 'avanzó',
  pushed: 'Se recogieron {commits} commits en {branch} (ahora {head}).',
  wiped: '{id}: borrado.',
  wipedSaved: '{id}: su trabajo se guardó en {branch} y después se borró.',
  queued: '{id}: su dispositivo está desconectado; el borrado se hará cuando vuelva a conectarse.',
  needsChoice:
    '{id}: tiene trabajo ({dirty} archivos sin confirmar, {ahead} commits que el repositorio canónico no tiene): añade --save o --discard.',
  refused: '{id}: no se borró ({reason}). {error}',
};
