/** Spanish for `transfer` (docs/recipes/transfer-from-claude-code.md). Command names, flags and `{placeholders}` stay as they are. */
import type { TransferCopy } from './index.ts';

export const transferEs: TransferCopy = {
  usage:
    'uso: {command} transfer [export] [<carpeta>] [--project <ruta>] [--claude-home <carpeta>] [--include user-instructions,local-instructions] [--source <slug> | --all-sources] [--transcripts K] [--turns M] [--result-kb N] [--workflow-runs N] [--exclude <glob>]… [--no-plans | --plans-only] [--no-ledger] [--parent | --parent-item <id>…] [--no-parent-instructions] [--keep-history] [--no-uncommitted] [--out <archivo.zip> | --to <servidor>] [--pin <sha256>] [--password-stdin] [--project-id <id>] [--analysis] [--no-knowledge] [--continue] [--yes] [--json]',
  intro:
    'Lee la carpeta de Claude Code de este proyecto (solo la lee), reúne su memoria, los archivos CLAUDE.md, los planes, el registro de tareas, las ejecuciones de flujos y los chats recientes en un paquete sin ningún secreto, y lo envía a {app} para aplicarlo sin IA, o lo guarda con --out.',
  missingValue: '{flag} necesita un valor',
  unknownFlag: 'opción desconocida "{flag}" para transfer',
  unknownInclude: '--include acepta user-instructions o local-instructions, no "{part}"',
  badBound: '{flag} acepta un número entero de 0 a {max}',
  outAndTo: 'Indica --out (guardar el paquete) o --to (enviarlo), no ambos.',
  exportNoServer: '--project-id, --analysis y --continue necesitan un servidor: quita export y --out.',
  noClaudeHome: 'No hay una carpeta de Claude Code en {path}: indícala con --claude-home <carpeta>.',
  noClaudeProject:
    'Claude Code no tiene un proyecto para {path} (se buscó {looked}). Ejecútalo en la carpeta donde trabajó Claude Code, o indícala con --project <ruta>.',
  tooLarge: 'El paquete ocupa {bytes} bytes, por encima del límite de {max}: reduce --transcripts o --turns.',
  title: 'Transferencia desde Claude Code: {path}',
  source: 'Leído de {dir} (solo lectura; allí no cambió nada).',
  partMemory: 'Memoria: {count} notas, {bytes}',
  partInstructions: 'Instrucciones: {count} archivos (CLAUDE.md, AGENTS.md, reglas), {bytes}',
  siblings: 'También hay {count} carpetas más de Claude Code para este repositorio (subcarpetas y worktrees):',
  siblingSubfolder: '  {slug} (subcarpeta {area}): {transcripts} chats, {memory} notas{included}',
  siblingWorktree: '  {slug} (worktree {path}): {transcripts} chats, {memory} notas{included}',
  siblingIncluded: ', incluida',
  siblingsHint: 'Añade una con --source <slug>, o todas con --all-sources.',
  partUser: 'Tu propio CLAUDE.md: incluido',
  partPlans: 'Planes: {count}, {bytes}',
  planRebuilt:
    '  {name}: reconstruido desde la transcripción ({writes} escrituras, {applied} ediciones aplicadas, {skipped} omitidas)',
  partLedger: 'Registro: {done} hechas, {inProgress} en curso, {open} sin empezar',
  partWorkflows: 'Ejecuciones de flujos: {runs}, agentes: {agents} (en marcha: {live}, nunca empezaron: {never})',
  partTranscripts: 'Chats: los últimos {turns} turnos de {sessions} sesiones, {bytes}',
  partMissing: '{part}: no se encontró nada',
  bundle: 'Paquete: {files} archivos, {bytes} comprimido',
  noSecrets: 'Secretos: no se encontró ninguno.',
  secrets: 'Secretos: se quitaron {count}, cada uno sustituido por [secret:NAME]:',
  secretAt: '  {place} ({rule})',
  cuts: 'Lo que dejaron fuera los límites:',
  cutAt: '  {path}: {what}',
  cutFile: 'recortado a {kept} de {total} bytes',
  cutCount: 'se conservaron {kept} de {total}',
  cutTurns: 'los últimos {kept} de {total} turnos',
  cutResult: 'resultado recortado a {kept} de {total} bytes',
  cutTurn: '{kept} de {total} turnos enteros, el resto recortado',
  confirm: '¿Enviar esto a {server} y aplicarlo al proyecto {project}? [y/N] ',
  confirmNew:
    'Esta carpeta todavía no es un proyecto en {server}. ¿Importar {folder} allí como un proyecto nuevo (el análisis con IA solo con --analysis) y después enviar esto y aplicarlo? [y/N] ',
  importingFolder: 'Importando {folder} como un proyecto nuevo ({files} archivos)…',
  importFailed: 'No se pudo importar la carpeta como proyecto ({status}): {message}',
  folderTooLarge:
    'Esta carpeta es demasiado grande para importarla desde aquí. Impórtala en la pantalla Importar del servidor y pasa --project-id <id>.',
  importingHead: 'Importando {folder} como proyecto nuevo desde su último commit ({files} archivos)…',
  uncommitted:
    'Los cambios sin commit y los archivos sin seguimiento se quedan aquí: el proyecto se importa tal como está en su último commit (HEAD).',
  badPin: '--pin acepta una huella SHA-256: 64 dígitos hexadecimales, con dos puntos o sin ellos',
  unreachable: 'No se pudo abrir una conexión segura con {server}: {message}',
  pinFirst:
    'Este equipo no se ha conectado antes a {server}. La huella SHA-256 de su certificado es:\n  {fingerprint}\nCompárala con la que muestra ese equipo (Ajustes › Abrir en mi red, o lo que imprimió `{command} serve`).',
  pinTrust: '¿Confiar en este certificado y recordarlo para {server}? [y/N] ',
  pinSaved: 'Se guardó el certificado de {server} en {file}.',
  pinNotTrusted: 'No se confió en el certificado. No se envió nada.',
  pinNeeded:
    '{server} presenta un certificado que este equipo no ha visto (SHA-256 {presented}), y esto no es una terminal, así que no se puede preguntar. Compruébalo en ese equipo y luego indica --pin <huella>.',
  pinChanged:
    '{server} presenta un certificado distinto del guardado (guardado {saved}, ahora {presented}). No se envió nada. Si ese equipo tiene de verdad un certificado nuevo, compruébalo allí e indica --pin <huella nueva>.',
  pinWrongGiven: '{server} presenta el certificado {presented}, no el que indica --pin ({given}). No se envió nada.',
  passwordPrompt: 'Contraseña de {server}: ',
  passwordNeeded: '{server} pide su contraseña, y esto no es una terminal: pásala con --password-stdin.',
  passwordWrong: 'Esa contraseña no es la de {server}. No se envió nada.',
  passwordLocked:
    '{server} bloqueó esta dirección tras demasiadas contraseñas incorrectas: espera un minuto y vuelve a intentarlo.',
  loginFailed: '{server} rechazó el inicio de sesión (estado {status}).',
  noProject: 'Indica el proyecto al que aplicar la transferencia: --project-id <id>.',
  needYes: 'Esto no es una terminal, así que no se puede preguntar: añade --yes para enviarlo sin preguntar.',
  notSent: 'No se envió nada.',
  saved: 'El paquete se guardó en {path}.',
  uploadFailed: 'No se pudo subir el paquete: {message}',
  noEndpoint:
    '{server} todavía no acepta transferencias de Claude Code: actualízalo, o guarda el paquete con --out e impórtalo más tarde.',
  applied: 'Enviado. Transferencia {id} en el proyecto {project}: {status}.',
  continued:
    'Hay una sesión lista para continuar desde Claude Code ({session}). Su primer mensaje está redactado, no enviado:',
  noOwnFolder:
    'Claude Code no tiene una carpeta propia para este repositorio: lo que hizo aquí está en las carpetas de encima, ofrecido abajo.',
  itemsOf: '{kind} ({count}), por id corto (deja uno fuera con --exclude <id>):',
  item: '  {short} (id completo {id})',
  kindMemory: 'Notas',
  kindPlan: 'Planes',
  kindTranscript: 'Conversaciones',
  kindWorkflowRun: 'Ejecuciones de flujos',
  kindLedger: 'Registro de tareas',
  kindInherited: 'Instrucciones heredadas',
  parentOffer:
    '{chats} chats, {notes} notas y {runs} ejecuciones de flujos de la carpeta de Claude Code de {path} trabajaron en este repositorio{included}:',
  parentItem: '  {kind} {short}, por {reasons}',
  parentHint: 'Añádelos con --parent, o uno con --parent-item <id>.',
  inherited: 'Instrucciones heredadas [{id}]: {file} de {path} ({bytes}), llevadas como archivo de reglas.',
  inheritedOversized:
    'Instrucciones heredadas [{id}]: {file} de {path} ({bytes}), por encima del límite de una sesión: las sesiones reciben sus secciones de carga fija, su comienzo y su índice de secciones.',
  leftOut: 'Fuera ({count}):',
  leftPattern: '  {kind} [{short}]: coincide con --exclude {pattern}',
  leftPicked: '  {kind} [{short}]: no elegido',
  leftPartOff: '  {kind} [{short}]: su parte está desactivada',
  leftMissing: '  {kind} [{short}]: nombrado en un chat, pero el archivo ya no existe',
  plansOnlyConflict: '--plans-only y --no-plans no pueden usarse juntos.',
  plansOnlyNeedsProject:
    '--plans-only actualiza los planes de un proyecto que ya existe: esta carpeta no está vinculada a uno, indícalo con --project-id <id>.',
  leftParentNotPicked: '  {kind} [{short}]: en una carpeta superior, no elegido',
  foreign: 'Estas notas nombran otro repositorio: puede que sean de otro proyecto:',
  foreignAt: '  {note} nombra {other}',
  foreignHint: 'Deja una fuera con --exclude <id>.',
  gitDetached: '(separada)',
  gitKept: 'Git: {branch} en {commit}, con su historial ({commits} commits, {branches} ramas, {tags} etiquetas).',
  gitHeadOnly: 'Git: {branch} en {commit}, solo su último commit (no se pudo llevar el historial: {reason}).',
  gitHeadOnlySecret:
    'Git: {branch} en {commit}, solo su último commit: el historial contiene algo que parece un secreto (el valor no se muestra):',
  gitFinding: '  en el commit {commit}: {path} ({rule})',
  gitKeepHint: 'Quítalo del historial, o lleva el historial de todos modos con --keep-history.',
  gitSecretAtHead:
    'El último commit lo contiene: la carpeta se importa tal como está en su último commit, y la importación mueve cada valor a los secretos del proyecto antes de su primer commit.',
  uncommittedCarried:
    'Trabajo sin confirmar: {modified} cambiados, {deleted} borrados, {untracked} archivos nuevos ({lines} líneas), llevados en la rama {branch} (la rama principal sigue en el último commit).',
  uncommittedSkipped: 'Trabajo sin confirmar: se queda atrás (--no-uncommitted).',
  uncommittedRefused:
    'El trabajo sin confirmar se queda atrás: {path} contiene algo que parece un secreto ({rule}); --keep-history lo lleva de todos modos.',
  nestedIn: 'Este repositorio está dentro de {outer}: será su propio proyecto, nunca una parte de aquel.',
  gitExisting:
    'El proyecto ya existe en el servidor: el historial de git y el trabajo sin confirmar solo viajan cuando se importa un proyecto nuevo, así que su repositorio queda como está.',
  importingHistory:
    'Importando {folder} como proyecto nuevo con su historial de git y sus ramas ({files} archivos en su último commit)…',
};
