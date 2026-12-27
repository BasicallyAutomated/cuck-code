/** Portuguese for `{command} tree` (devices D8). Command names, flags and `{placeholders}` stay as they are. */
import type { TreeCopy } from './index.ts';

export const treePt: TreeCopy = {
  usage:
    'uso: {command} tree list [--device <id|hub>] | {command} tree get <árvore> | {command} tree sync <árvore> [--no-fast-forward] | {command} tree push <árvore> [--wip] | {command} tree wipe <árvore> | --device <id|hub> | --all [--save | --discard]   (todos: [--project <id>] [--server <url>] [--json])',
  line: '{id}  {device}  {branch}  {status}  à frente {ahead} atrás {behind}  sem commit {dirty}  {head}  {path}',
  offline: '(desconectado)',
  device:
    'Dispositivo {name}: {queued} exclusões aguardam que ele se conecte; {hidden} árvores de projetos que você não pode ver.',
  canonical: 'Repositório canônico: {path} ({branch} em {head}); nunca é apagado daqui.',
  none: 'Nenhuma árvore de trabalho.',
  noProject:
    'Esta pasta não está ligada a nenhum projeto nesse servidor: informe --project <id> (ou execute {command} uma vez na pasta).',
  noSuchTree: 'Nenhuma árvore de trabalho deste projeto começa com {tree}.',
  ambiguous: 'Mais de uma árvore de trabalho começa com {tree}: informe mais do id.',
  synced: 'Trazidos {fetched} commits da branch canônica; a branch: {held}.',
  moved: 'avançou',
  pushed: 'Coletados {commits} commits em {branch} (agora {head}).',
  wiped: '{id}: apagada.',
  wipedSaved: '{id}: o trabalho foi salvo em {branch} e depois ela foi apagada.',
  queued: '{id}: o dispositivo está desconectado; a exclusão roda quando ele se conectar de novo.',
  needsChoice:
    '{id}: tem trabalho ({dirty} arquivos sem commit, {ahead} commits que o repositório canônico não tem): adicione --save ou --discard.',
  refused: '{id}: não foi apagada ({reason}). {error}',
};
