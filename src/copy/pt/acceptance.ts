/** Portuguese: the `acceptance` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const acceptance = {
  verbatim: '{text}',
  label: 'Aceitação',
  title: 'Lista de aceitação',
  regionLabel: 'Os critérios de aceitação do projeto, suas execuções e as mudanças propostas',
  errorTitle: 'Não foi possível carregar a lista de aceitação',
  empty: {
    title: 'Ainda não há lista de aceitação',
    description:
      'Adicione .cuck/acceptance.json ao repositório: os critérios que devem ser atendidos quando o trabalho estiver pronto, cada um com o comando que o verifica. O agente marca um critério como atendido somente ao executá-lo.',
  },
  invalid: 'O arquivo não é uma lista de aceitação: {error}',
  summary: '{passing} de {total} critérios atendidos',
  enforced: 'Só uma execução conta: um critério marcado à mão, ou com critérios alterados, não conta.',
  notEnforced:
    'O arquivo é aceito como está escrito. Ative “lista de aceitação” nas configurações de qualidade do projeto para contar só as execuções.',
  commands: {
    init: 'Início: {command}',
    smoke: 'Verificação rápida: {command}',
    changed:
      'O comando de início ou de verificação rápida do arquivo difere do aprovado; as sessões executam o aprovado.',
  },
  items: { title: 'Critérios' },
  state: {
    passing: 'Atendido',
    failing: 'Não atendido',
    unverified: 'Não verificado',
    unapproved: 'Não aprovado',
    missing: 'Ausente',
  },
  stateHint: {
    unverified: 'Marcado como atendido no arquivo, sem nenhuma execução por trás.',
    unapproved: 'Seus critérios mudaram sem que uma pessoa os aprovasse.',
    missing: 'Aprovado e depois retirado do arquivo sem um cartão: conta como falhando.',
  },
  verify: {
    command: 'Verificado por {command}',
    check: 'Verificado pela verificação “{check}” da definição de pronto',
  },
  run: {
    passed: 'A última execução passou',
    failed: 'A última execução falhou (saída {code})',
    unfinished: 'A última execução não terminou',
    never: 'Nunca executado',
    show: 'Mostrar a saída da última execução de {id}',
    hide: 'Ocultar a saída da última execução de {id}',
  },
  spec: {
    title: 'Especificação congelada',
    show: 'Mostrar a especificação',
    hide: 'Ocultar a especificação',
    changed: 'A especificação no repositório mudou depois de adotada; esta é a cópia adotada.',
  },
  proposals: {
    title: 'Mudanças propostas',
    none: 'Nenhuma mudança aguardando.',
    pending: 'Aguardando você',
    accepted: 'Aceita',
    dropped: 'Descartada',
    add: 'Adicionar {id}: {title}',
    change: 'Alterar {id}: {title}',
    remove: 'Remover {id}',
    init: 'Definir o comando de início: {command}',
    smoke: 'Definir a verificação rápida: {command}',
    initNone: 'Remover o comando de início',
    smokeNone: 'Remover a verificação rápida',
    accept: 'Aceitar',
    drop: 'Descartar',
    readOnly: 'Você pode ler este projeto, mas não alterar a lista.',
    failed: 'Não foi possível responder à proposta',
  },
} as const satisfies Translation<Catalog['acceptance']>;
