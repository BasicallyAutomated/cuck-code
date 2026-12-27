/** Spanish copy for the Build Program workflow template (same keys as ../en/buildProgram.ts). */
export const buildProgram = {
  title: 'Programa de construcción',
  description:
    'Construye un proyecto planificado en carriles paralelos, fusionados por lotes detrás de una sola puerta. Pide el plan, los repositorios y las máquinas.',
  starter: {
    plan: {
      label: 'El plan',
      help: 'Lo que quieres construir, con tus propias palabras. El primer barrido lo convierte en líneas del registro, una por entregable.',
    },
    repos: {
      label: 'Los repositorios',
      help: 'Cada repositorio que construye el programa. Cada uno tiene su propia rama de integración y su propia cola de fusión.',
    },
    machines: {
      label: 'Las máquinas',
      help: 'Las máquinas que puede usar. Una debe tener la rama de integración; las demás toman carriles y partes de la puerta.',
    },
    problems: {
      no_plan: 'Escribe primero el plan.',
      no_repo: 'Indica al menos un repositorio.',
      bad_repo_name: 'El nombre de un repositorio solo usa letras, cifras, puntos, guiones y guiones bajos.',
      no_machine: 'Elige al menos una máquina.',
      no_integration_machine: 'Una máquina debe tener la rama de integración.',
    },
  },
  phase: {
    plan: 'Plan y registro',
    sweep: 'Barrido',
    lanes: 'Carriles',
    preflight: 'Comprobación previa',
    merge: 'Cola de fusión',
    gate: 'Puerta de la oleada',
    close: 'Cierre',
  },
  heartbeat: {
    resumed: 'Se reanudó el programa de construcción ({why}).',
    flagged: 'El programa de construcción te necesita: {why}.',
    idle: '{machine} estuvo inactiva mientras {job} esperaba.',
  },
} as const;
