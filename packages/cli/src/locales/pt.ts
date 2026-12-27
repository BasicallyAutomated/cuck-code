/** Portuguese for `/init` and `cuck init` (A2.26). Command names, flags and `{placeholders}` stay as they are. */
import type { InitCopy } from './index.ts';

export const initPt: InitCopy = {
  working:
    'Lendo a pasta para o /init (cada comando que ele encontra pede permissão antes de rodar; /init --no-run não roda nenhum)…',
  usage:
    'Não entendi: {value}. /init [quick|standard|deep] [--refresh] [--no-run], depois /init show|keep|drop <n…>, /init edit <n>, /init apply ou /init cancel.',
  proposed: '/init propõe {count} itens ({depth}); nada é escrito até /init apply:',
  nothingToPropose: '/init não tem nada a propor aqui.',
  nothingChanged: 'Nada mudou desde o último /init: não há diferenças a propor.',
  invariantTarget: 'o registro de invariantes',
  tripwireTarget: 'uma memória de alerta',
  keptFiles: 'Arquivos de instruções mantidos como estão: {list}.',
  keptTargets: 'O /init não os escreve, então ficam como estão: {list}.',
  commands: 'Comandos: {list}.',
  proven: 'comprovado',
  notProven: 'não comprovado',
  notRun: 'não rodou: --no-run',
  explorers: 'Profundo: um explorador por módulo para começar: {list}.',
  next: '/init show <n> lê um, /init drop <n…> ou /init keep <n…> decide, /init edit <n> abre um rascunho, /init apply escreve o que foi mantido, /init cancel descarta tudo.',
  noReview: 'Não há proposta do /init para revisar: rode /init primeiro.',
  noItem: 'Não existe o item {number} (a proposta tem {count}).',
  notEditable: 'O item {number} é uma regra sem texto para editar: mantenha ou descarte.',
  editDraft: 'O item {number} está em {path}: edite no seu editor e salve; /init apply usa a sua versão.',
  cancelled: 'A proposta do /init foi descartada; nada foi escrito.',
  applied: '/init escreveu {files} arquivos, {invariants} invariantes e {tripwires} alertas.',
  written: 'Escrito: {list}.',
  skipped: 'Não aplicado: {item} ({reason}).',
  headless: {
    usage:
      'Uso: {command} init [quick|standard|deep] [--refresh] [--yes] [--folder <caminho>]. Sem --yes só propõe e não escreve nada.',
    proposed: '{command} init propõe {count} item(ns) ({depth}):',
    needsYes: 'Nada foi escrito. Rode {command} init --yes para escrever o que foi proposto.',
    unknownFlag: 'Opção desconhecida {flag}.',
    missingValue: '{flag} precisa de um valor.',
  },
};
