/** Spanish for `/init` and `cuck init` (A2.26). Command names, flags and `{placeholders}` stay as they are. */
import type { InitCopy } from './index.ts';

export const initEs: InitCopy = {
  working:
    'Leyendo la carpeta para /init (cada comando que encuentra pide permiso antes de ejecutarse; /init --no-run no ejecuta ninguno)…',
  usage:
    'No se entendió: {value}. /init [quick|standard|deep] [--refresh] [--no-run], luego /init show|keep|drop <n…>, /init edit <n>, /init apply o /init cancel.',
  proposed: '/init propone {count} elementos ({depth}); no se escribe nada hasta /init apply:',
  nothingToPropose: '/init no tiene nada que proponer aquí.',
  nothingChanged: 'Nada cambió desde el último /init: no hay diferencias que proponer.',
  invariantTarget: 'el registro de invariantes',
  tripwireTarget: 'una memoria de alerta',
  keptFiles: 'Archivos de instrucciones que se dejan como están: {list}.',
  keptTargets: '/init no los escribe, así que se dejan igual: {list}.',
  commands: 'Comandos: {list}.',
  proven: 'comprobado',
  notProven: 'sin comprobar',
  notRun: 'no se ejecutó: --no-run',
  explorers: 'Profundo: un explorador por módulo para empezar: {list}.',
  next: '/init show <n> lee uno, /init drop <n…> o /init keep <n…> decide, /init edit <n> abre un borrador, /init apply escribe lo que se conserva, /init cancel descarta todo.',
  noReview: 'No hay una propuesta de /init que revisar: ejecuta /init primero.',
  noItem: 'No existe el elemento {number} (la propuesta tiene {count}).',
  notEditable: 'El elemento {number} es una regla sin texto que editar: consérvala o descártala.',
  editDraft: 'El elemento {number} está en {path}: edítalo en tu editor y guarda; /init apply toma tu versión.',
  cancelled: 'Se descartó la propuesta de /init; no se escribió nada.',
  applied: '/init escribió {files} archivos, {invariants} invariantes y {tripwires} alertas.',
  written: 'Escrito: {list}.',
  skipped: 'No se aplicó: {item} ({reason}).',
  headless: {
    usage:
      'Uso: {command} init [quick|standard|deep] [--refresh] [--yes] [--folder <ruta>]. Sin --yes solo propone y no escribe nada.',
    proposed: '{command} init propone {count} elemento(s) ({depth}):',
    needsYes: 'No se escribió nada. Ejecuta {command} init --yes para escribir lo que se propone.',
    unknownFlag: 'Opción desconocida {flag}.',
    missingValue: '{flag} necesita un valor.',
  },
};
