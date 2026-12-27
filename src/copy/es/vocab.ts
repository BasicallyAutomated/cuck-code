/** Spanish: the `vocab` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const vocab = {
  module: {
    standard: 'Código',
  },
  agent: {
    standard: 'el agente',
  },
  subagents: {
    standard: 'subagentes',
  },
  chooseModel: {
    standard: 'Elegir un modelo',
  },
  startSession: {
    standard: 'Nueva sesión',
  },
  watchMode: {
    standard: 'Vista en directo',
  },
  permissionRequest: {
    standard: 'Solicitud de permiso',
  },
  killSwitch: {
    standard: 'Detenerlo todo',
  },
  bypassMode: {
    standard: 'Omitir permisos',
  },
  reviewer: {
    standard: 'el revisor',
  },
  supervisor: {
    standard: 'el supervisor',
  },
  checkpoints: {
    standard: 'Puntos de control',
  },
  memory: {
    standard: 'Memoria',
  },
  machines: {
    standard: 'Máquinas',
  },
} as const satisfies Translation<Catalog['vocab']>;
