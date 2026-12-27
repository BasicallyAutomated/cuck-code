/** Portuguese: the `mcpConnections` module of the English catalog, translated (same keys). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const mcpConnections = {
  settingsTitle: 'Conexões do Claude Code',
  /** A name the person or the data gave (an organisation's, a connection's). */
  dataName: '{name}',
  intro:
    'Vincule o Claude Code, ou outro cliente MCP, a este app. Ele age por você, só nos projetos que você escolher. Sempre pode ler; só altera algo com uma permissão que você ativar aqui.',
  endpointLabel: 'Endereço do servidor',
  endpointDescription: 'Informe este endereço ao cliente, junto com o token da conexão.',
  regionLabel: 'Conexões do Claude Code',
  errorTitle: 'Não foi possível carregar suas conexões',
  empty: {
    title: 'Nenhuma conexão ainda',
    description: 'Adicione uma e depois passe o token ao Claude Code. Uma conexão nova só pode ler.',
  },
  add: 'Adicionar uma conexão',
  listLabel: 'Conexões',
  clients: { claudeCode: 'Claude Code', claudeAi: 'claude.ai', other: 'Outro cliente MCP' },
  readOnly: 'Somente leitura',
  canChange: { one: 'Pode alterar {count} coisa', other: 'Pode alterar {count} coisas' },
  projects: { one: 'Só {count} projeto', other: 'Só {count} projetos' },
  allProjects: 'Todos os projetos de lá',
  lastUsed: 'Usada pela última vez',
  neverUsed: 'Ainda não usada',
  alwaysReadOnly:
    'Uma conexão do claude.ai é sempre somente leitura, para que uma conta pessoal do Claude nunca altere seu trabalho.',
  writesForbidden: 'Este app não permite permissões de escrita: suas conexões só podem ler.',
  scopes: {
    title: 'O que {label} pode alterar',
    description: 'Cada uma fica desativada até você ativá-la, e ativar uma pede que você confirme que é você.',
    projectsWrite: 'Alterar projetos',
    projectsWriteDescription: 'Renomear um projeto e definir o comando de testes (este último pergunta antes).',
    sessions: 'Iniciar e conduzir sessões de agentes',
    sessionsDescription: 'Separada das alterações em projetos. Nenhuma ferramenta a usa ainda.',
    machines: 'Usar máquinas',
    machinesDescription: 'Acesso direto e total às máquinas de trabalho. Separada. Nenhuma ferramenta a usa ainda.',
    memory: 'Escrever a memória compartilhada',
    memoryDescription:
      'Lembrar, corrigir e esquecer notas, e atualizar os documentos do projeto. A memória do Claude Code se junta à deste app.',
    groupTitle: 'Permissões de escrita',
  },
  revoke: 'Revogar',
  revokeConfirm: {
    title: 'Revogar {label}?',
    description:
      'O token para de funcionar na hora. Será preciso vincular o Claude Code de novo para chegar a este app.',
    confirm: 'Revogar',
  },
  dialog: {
    title: 'Adicionar uma conexão',
    submit: 'Adicionar',
    labelLabel: 'Nome',
    labelPlaceholder: 'Claude Code no meu notebook',
    clientLabel: 'Cliente',
    labelRequired: 'Dê um nome à conexão.',
    projectsLabel: 'Projetos que ela alcança',
    projectsDescription: 'Ela vê só estes projetos deste computador, nada mais.',
    projectsRequired: 'Escolha pelo menos um projeto.',
  },
  created: {
    title: 'Conexão adicionada',
    token: 'Token da conexão',
    command: 'Comando para adicioná-la ao Claude Code',
    done: 'Pronto',
    commandTemplate: "claude mcp add --transport http {name} {url} --header 'Authorization: Bearer {token}'",
  },
  policy: {
    title: 'Permissões de escrita neste app',
    toggle: 'Proibir permissões de escrita',
    description: 'Quando ativado, toda conexão a este app só pode ler aqui, e ninguém pode conceder mais a ela.',
  },
  saveFailed: 'A conexão não foi alterada',
} as const satisfies Translation<Catalog['mcpConnections']>;
