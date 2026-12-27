/** Portuguese copy for the Build Program workflow template (same keys as ../en/buildProgram.ts). */
export const buildProgram = {
  title: 'Programa de construção',
  description:
    'Constrói um projeto planejado em faixas paralelas, mescladas em lotes atrás de uma única porta. Pede o plano, os repositórios e as máquinas.',
  starter: {
    plan: {
      label: 'O plano',
      help: 'O que você quer construir, com suas próprias palavras. A primeira varredura o transforma em linhas do registro, uma por entrega.',
    },
    repos: {
      label: 'Os repositórios',
      help: 'Cada repositório que o programa constrói. Cada um tem seu próprio ramo de integração e sua própria fila de mesclagem.',
    },
    machines: {
      label: 'As máquinas',
      help: 'As máquinas que ele pode usar. Uma deve ter o ramo de integração; as outras recebem faixas e partes da porta.',
    },
    problems: {
      no_plan: 'Escreva o plano primeiro.',
      no_repo: 'Indique pelo menos um repositório.',
      bad_repo_name: 'O nome de um repositório usa apenas letras, dígitos, pontos, hífens e sublinhados.',
      no_machine: 'Escolha pelo menos uma máquina.',
      no_integration_machine: 'Uma máquina deve ter o ramo de integração.',
    },
  },
  phase: {
    plan: 'Plano e registro',
    sweep: 'Varredura',
    lanes: 'Faixas',
    preflight: 'Verificação prévia',
    merge: 'Fila de mesclagem',
    gate: 'Porta da onda',
    close: 'Fechamento',
  },
  heartbeat: {
    resumed: 'O programa de construção foi retomado ({why}).',
    flagged: 'O programa de construção precisa de você: {why}.',
    idle: '{machine} ficou ociosa enquanto {job} esperava.',
  },
} as const;
