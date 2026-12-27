/** Portuguese: the `credentials` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const credentials = {
  label: 'Credenciais',
  dataName: '{name}',
  settings: {
    intro:
      'Chaves de API, logins, chaves SSH e segredos que seus agentes podem usar pelo nome. Um agente nunca vê um valor: ele escreve um marcador ({envVar} em um comando, {placeholder} em uma solicitação HTTP), o valor é colocado logo antes de a ação ser executada e é removido de tudo o que volta. Um comando ao qual você permite uma credencial é diferente: ele roda com o valor real, então um comando pode mostrá-lo (dividido, invertido, codificado). Permita comandos só para credenciais cujos comandos você confiaria ao agente, e prefira solicitações HTTP. Aqui os valores também são só de escrita: depois de salvos, nunca mais são mostrados.',
    engineNote:
      'As execuções do Claude Code recebem credenciais só pela ferramenta http_request que este app empresta (e list_credentials), nunca em comandos com credenciais nem como variáveis de ambiente do próprio Claude Code: as ferramentas de arquivo do Claude Code poderiam ler o que um comando tenha escrito.',
    execNote:
      'Um comando com uma credencial roda com o valor real e pode mostrá-lo: você é consultado a cada vez (a menos que a credencial seja confiável). Um comando não pode ser limitado a hosts. Comandos no sandbox desta máquina não têm rede; as solicitações HTTP vão só para os hosts que você listar.',
    regionLabel: 'Suas credenciais',
    errorTitle: 'Não foi possível carregar suas credenciais',
    empty: {
      title: 'Ainda não há credenciais',
      description: 'Adicione uma e seus agentes poderão usá-la pelo nome sem nunca vê-la.',
    },
    add: 'Adicionar uma credencial',
    rules: 'Editar',
    replace: 'Substituir o valor',
    uses: 'Uso',
    delete: 'Excluir',
    deleteConfirm: {
      title: 'Excluir {name}?',
      description: 'Os agentes não poderão mais usá-la. O registro de uso vai junto.',
      confirm: 'Excluir',
    },
  },
  type: {
    api_key: 'Chave de API ou token',
    login: 'Login',
    ssh_key: 'Chave SSH',
    secret: 'Segredo',
    env_set: 'Variáveis de ambiente',
  },
  tool: {
    exec: 'Comandos',
    http: 'Solicitações HTTP',
    browser: 'Login no navegador',
  },
  field: {
    value: 'Valor',
    password: 'Senha',
    username: 'Usuário',
    totp: 'Semente do autenticador (opcional)',
    privateKey: 'Chave privada',
    passphrase: 'Frase secreta (opcional)',
  },
  meta: {
    hub: 'Guardada no AutoHUB',
    trusted: 'Usada sem perguntar',
    asks: 'Pergunta no primeiro uso de cada sessão',
    everyProject: 'Todos os projetos',
    someProjects: 'Alguns projetos',
    noHosts: 'Sem hosts HTTP',
    hosts: 'Hosts: {hosts}',
    fingerprint: 'Impressão {fingerprint}',
    endsWith: 'Termina em {mask}',
    lastUsed: 'Último uso',
    neverUsed: 'Nunca usada',
  },
  dialog: {
    addTitle: 'Adicionar uma credencial',
    add: 'Salvar',
    name: 'Nome',
    nameHelp: 'O que os agentes escrevem: letras maiúsculas, dígitos e _ (por exemplo GITHUB_TOKEN).',
    nameInvalid: 'Use letras maiúsculas, dígitos e _, de 2 a 64, sem começar com CC_.',
    type: 'Tipo',
    description: 'Descrição (opcional)',
    envSet: 'Variáveis',
    envSetHelp: 'Um NOME=valor por linha. Cada valor tem pelo menos 8 caracteres.',
    envSetInvalid: 'Cada linha é NOME=valor, com um valor de pelo menos 8 caracteres.',
    valueRequired: 'Este valor é obrigatório.',
    valueShort: 'Pelo menos 8 caracteres: um valor mais curto não poderia ser mantido fora da saída.',
    tools: 'Pode ser usada por',
    hosts: 'Hosts HTTP',
    hostsHelp:
      'Um host por linha (api.example.com, ou host:porta). Solicitações para qualquer outro host são recusadas.',
    hostsRequired: 'Solicitações HTTP precisam de pelo menos um host.',
    hostsInvalid: 'Um nome de host por linha, opcionalmente com :porta.',
    trusted: 'Usar sem perguntar',
    trustedHelp:
      'Desligado (recomendado): o primeiro uso em cada sessão pergunta a você, qualquer que seja o modo da sessão.',
    fillAnywhere: 'Preencher em endereços e corpos',
    fillAnywhereHelp:
      'Desligado (recomendado): uma solicitação HTTP só pode pôr a credencial em um cabeçalho. Ligado: também no endereço e no corpo, onde a própria solicitação poderia publicá-la em um lugar público.',
    rulesTitle: 'Editar {name}',
    rulesSave: 'Salvar',
    replaceTitle: 'Substituir {name}',
    replaceHelp: 'O valor antigo é substituído e não pode ser mostrado de novo.',
    replaceSave: 'Substituir',
  },
  usage: {
    title: 'Onde {name} foi usada',
    regionLabel: 'O registro de uso',
    errorTitle: 'Não foi possível carregar o registro de uso',
    empty: 'Ainda não foi usada.',
    close: 'Fechar',
    outcome: {
      used: 'Usada',
      refused: 'Recusada',
      declined: 'Negada',
      failed: 'Falhou',
    },
  },
  hub: {
    title: 'Do AutoHUB',
    intro:
      'Credenciais que você compartilhou com este app no AutoHUB. Uma vinculada guarda o valor no AutoHUB: ele é pedido no momento do uso e nunca é guardado aqui.',
    notLinked: 'Este app não está vinculado ao AutoHUB.',
    notOffered: 'O AutoHUB vinculado ainda não compartilha credenciais (precisa da API do hub 2.6).',
    notYours: 'Outra pessoa neste servidor vinculou este app ao AutoHUB: só ela pode usar suas credenciais.',
    error: 'Não foi possível contatar o AutoHUB.',
    none: 'O AutoHUB não compartilha credenciais com este app.',
    link: 'Vincular',
    linked: 'Vinculada',
  },
  failed: {
    save: 'Não foi possível salvar a credencial',
    delete: 'Não foi possível excluir a credencial',
    link: 'Não foi possível vincular a credencial',
  },
} as const satisfies Translation<Catalog['credentials']>;
