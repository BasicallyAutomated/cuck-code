/** Portuguese for `transfer` (docs/recipes/transfer-from-claude-code.md). Command names, flags and `{placeholders}` stay as they are. */
import type { TransferCopy } from './index.ts';

export const transferPt: TransferCopy = {
  usage:
    'uso: {command} transfer [export] [<pasta>] [--project <caminho>] [--claude-home <pasta>] [--include user-instructions,local-instructions] [--source <slug> | --all-sources] [--transcripts K] [--turns M] [--result-kb N] [--workflow-runs N] [--exclude <glob>]… [--no-plans | --plans-only] [--no-ledger] [--parent | --parent-item <id>…] [--no-parent-instructions] [--keep-history] [--no-uncommitted] [--out <arquivo.zip> | --to <servidor>] [--pin <sha256>] [--password-stdin] [--project-id <id>] [--analysis] [--no-knowledge] [--continue] [--yes] [--json]',
  intro:
    'Lê a pasta do Claude Code deste projeto (só a lê), junta a memória, os arquivos CLAUDE.md, os planos, o registro de tarefas, as execuções de fluxos e as conversas recentes num pacote sem nenhum segredo, e o envia ao {app} para aplicá-lo sem IA, ou o salva com --out.',
  missingValue: '{flag} precisa de um valor',
  unknownFlag: 'opção desconhecida "{flag}" para transfer',
  unknownInclude: '--include aceita user-instructions ou local-instructions, não "{part}"',
  badBound: '{flag} aceita um número inteiro de 0 a {max}',
  outAndTo: 'Informe --out (salvar o pacote) ou --to (enviá-lo), não os dois.',
  exportNoServer: '--project-id, --analysis e --continue precisam de um servidor: tire export e --out.',
  noClaudeHome: 'Não há uma pasta do Claude Code em {path}: informe-a com --claude-home <pasta>.',
  noClaudeProject:
    'O Claude Code não tem um projeto para {path} (procurou-se {looked}). Execute na pasta em que o Claude Code trabalhou, ou informe-a com --project <caminho>.',
  tooLarge: 'O pacote tem {bytes} bytes, acima do limite de {max}: diminua --transcripts ou --turns.',
  title: 'Transferência do Claude Code: {path}',
  source: 'Lido de {dir} (só leitura; nada mudou lá).',
  partMemory: 'Memória: {count} notas, {bytes}',
  partInstructions: 'Instruções: {count} arquivos (CLAUDE.md, AGENTS.md, regras), {bytes}',
  siblings: 'Também há mais {count} pastas do Claude Code para este repositório (subpastas e worktrees):',
  siblingSubfolder: '  {slug} (subpasta {area}): {transcripts} chats, {memory} notas{included}',
  siblingWorktree: '  {slug} (worktree {path}): {transcripts} chats, {memory} notas{included}',
  siblingIncluded: ', incluída',
  siblingsHint: 'Adicione uma com --source <slug>, ou todas com --all-sources.',
  partUser: 'O seu próprio CLAUDE.md: incluído',
  partPlans: 'Planos: {count}, {bytes}',
  planRebuilt:
    '  {name}: reconstruído da transcrição ({writes} escritas, {applied} edições aplicadas, {skipped} ignoradas)',
  partLedger: 'Registro: {done} feitas, {inProgress} em andamento, {open} não iniciadas',
  partWorkflows: 'Execuções de fluxos: {runs}, agentes: {agents} (rodando: {live}, nunca começaram: {never})',
  partTranscripts: 'Conversas: os últimos {turns} turnos de {sessions} sessões, {bytes}',
  partMissing: '{part}: nada encontrado',
  bundle: 'Pacote: {files} arquivos, {bytes} compactado',
  noSecrets: 'Segredos: nenhum encontrado.',
  secrets: 'Segredos: {count} removidos, cada um trocado por [secret:NAME]:',
  secretAt: '  {place} ({rule})',
  cuts: 'O que os limites deixaram de fora:',
  cutAt: '  {path}: {what}',
  cutFile: 'cortado para {kept} de {total} bytes',
  cutCount: 'mantidos {kept} de {total}',
  cutTurns: 'os últimos {kept} de {total} turnos',
  cutResult: 'resultado cortado para {kept} de {total} bytes',
  cutTurn: '{kept} de {total} turnos inteiros, o resto cortado',
  confirm: 'Enviar isto para {server} e aplicar no projeto {project}? [y/N] ',
  confirmNew:
    'Esta pasta ainda não é um projeto em {server}. Importar {folder} lá como um projeto novo (a análise com IA só com --analysis) e depois enviar isto e aplicar nele? [y/N] ',
  importingFolder: 'Importando {folder} como um projeto novo ({files} arquivos)…',
  importFailed: 'Não foi possível importar a pasta como projeto ({status}): {message}',
  folderTooLarge:
    'Esta pasta é grande demais para importar daqui. Importe-a na tela Importar do servidor e passe --project-id <id>.',
  importingHead: 'Importando {folder} como projeto novo a partir do último commit ({files} arquivos)…',
  uncommitted:
    'As alterações sem commit e os arquivos não rastreados ficam aqui: o projeto é importado como está no último commit (HEAD).',
  badPin: '--pin aceita uma impressão digital SHA-256: 64 dígitos hexadecimais, com ou sem dois-pontos',
  unreachable: 'Não foi possível abrir uma conexão segura com {server}: {message}',
  pinFirst:
    'Este computador nunca se conectou a {server}. A impressão digital SHA-256 do certificado dele é:\n  {fingerprint}\nConfira com a que aquela máquina mostra (Configurações › Abrir na minha rede, ou o que `{command} serve` imprimiu).',
  pinTrust: 'Confiar neste certificado e lembrá-lo para {server}? [y/N] ',
  pinSaved: 'O certificado de {server} foi guardado em {file}.',
  pinNotTrusted: 'O certificado não foi aceito. Nada foi enviado.',
  pinNeeded:
    '{server} apresenta um certificado que este computador nunca viu (SHA-256 {presented}), e isto não é um terminal, então nada pode ser perguntado. Confira naquela máquina e depois passe --pin <impressão digital>.',
  pinChanged:
    '{server} apresenta um certificado diferente do guardado (guardado {saved}, agora {presented}). Nada foi enviado. Se aquela máquina tem mesmo um certificado novo, confira lá e passe --pin <nova impressão digital>.',
  pinWrongGiven: '{server} apresenta o certificado {presented}, não o que --pin indica ({given}). Nada foi enviado.',
  passwordPrompt: 'Senha de {server}: ',
  passwordNeeded: '{server} pede a senha, e isto não é um terminal: passe-a com --password-stdin.',
  passwordWrong: 'Essa senha não é a de {server}. Nada foi enviado.',
  passwordLocked: '{server} bloqueou este endereço depois de muitas senhas erradas: espere um minuto e tente de novo.',
  loginFailed: '{server} recusou o login (status {status}).',
  noProject: 'Indique o projeto em que aplicar a transferência: --project-id <id>.',
  needYes: 'Isto não é um terminal, então não dá para perguntar: adicione --yes para enviar sem perguntar.',
  notSent: 'Nada foi enviado.',
  saved: 'O pacote foi salvo em {path}.',
  uploadFailed: 'Não foi possível enviar o pacote: {message}',
  noEndpoint:
    '{server} ainda não aceita transferências do Claude Code: atualize-o, ou salve o pacote com --out e traga-o depois.',
  applied: 'Enviado. Transferência {id} no projeto {project}: {status}.',
  continued:
    'Uma sessão para continuar do Claude Code está pronta ({session}). A primeira mensagem está redigida, não enviada:',
  noOwnFolder:
    'O Claude Code não tem uma pasta própria para este repositório: o que ele fez aqui está nas pastas acima, oferecido abaixo.',
  itemsOf: '{kind} ({count}), por id curto (deixe um de fora com --exclude <id>):',
  item: '  {short} (id completo {id})',
  kindMemory: 'Notas',
  kindPlan: 'Planos',
  kindTranscript: 'Conversas',
  kindWorkflowRun: 'Execuções de fluxos',
  kindLedger: 'Registro de tarefas',
  kindInherited: 'Instruções herdadas',
  parentOffer:
    '{chats} conversas, {notes} notas e {runs} execuções de fluxos da pasta do Claude Code de {path} trabalharam neste repositório{included}:',
  parentItem: '  {kind} {short}, por {reasons}',
  parentHint: 'Adicione-os com --parent, ou um com --parent-item <id>.',
  inherited: 'Instruções herdadas [{id}]: {file} de {path} ({bytes}), levadas como arquivo de regras.',
  inheritedOversized:
    'Instruções herdadas [{id}]: {file} de {path} ({bytes}), acima do limite de uma sessão: as sessões recebem as seções de carga fixa, o começo e o índice de seções.',
  leftOut: 'De fora ({count}):',
  leftPattern: '  {kind} [{short}]: corresponde a --exclude {pattern}',
  leftPicked: '  {kind} [{short}]: não escolhido',
  leftPartOff: '  {kind} [{short}]: a parte dele está desligada',
  leftMissing: '  {kind} [{short}]: citado num chat, mas o arquivo não existe mais',
  plansOnlyConflict: '--plans-only e --no-plans não podem ser usados juntos.',
  plansOnlyNeedsProject:
    '--plans-only atualiza os planos de um projeto que já existe: esta pasta não está ligada a um, indique-o com --project-id <id>.',
  leftParentNotPicked: '  {kind} [{short}]: numa pasta acima, não escolhido',
  foreign: 'Estas notas citam outro repositório: talvez sejam de outro projeto:',
  foreignAt: '  {note} cita {other}',
  foreignHint: 'Deixe uma de fora com --exclude <id>.',
  gitDetached: '(desanexado)',
  gitKept: 'Git: {branch} em {commit}, com o histórico ({commits} commits, {branches} branches, {tags} tags).',
  gitHeadOnly: 'Git: {branch} em {commit}, só o último commit (não foi possível levar o histórico: {reason}).',
  gitHeadOnlySecret:
    'Git: {branch} em {commit}, só o último commit: o histórico contém algo que parece um segredo (o valor não é mostrado):',
  gitFinding: '  no commit {commit}: {path} ({rule})',
  gitKeepHint: 'Tire-o do histórico, ou leve o histórico mesmo assim com --keep-history.',
  gitSecretAtHead:
    'O último commit o contém: a pasta é importada como está no último commit, e a importação move cada valor para os segredos do projeto antes do primeiro commit.',
  uncommittedCarried:
    'Trabalho não confirmado: {modified} alterados, {deleted} apagados, {untracked} arquivos novos ({lines} linhas), levados na branch {branch} (a branch principal continua no último commit).',
  uncommittedSkipped: 'Trabalho não confirmado: fica para trás (--no-uncommitted).',
  uncommittedRefused:
    'O trabalho não confirmado fica para trás: {path} contém algo que parece um segredo ({rule}); --keep-history o leva mesmo assim.',
  nestedIn: 'Este repositório fica dentro de {outer}: vira um projeto próprio, nunca uma parte daquele.',
  gitExisting:
    'O projeto já existe no servidor: o histórico do git e o trabalho não confirmado só viajam quando um projeto novo é importado, então o repositório dele fica como está.',
  importingHistory:
    'Importando {folder} como projeto novo com o histórico do git e as branches ({files} arquivos no último commit)…',
};
