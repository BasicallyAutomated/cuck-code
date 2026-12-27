/** Portuguese: the `onlineRepos` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const onlineRepos = {
  label: 'Online',
  title: 'Repositórios online',
  intro:
    'Conecte este projeto a repositórios no GitHub, GitLab ou em qualquer servidor Git. Veja o que há de novo, mescle na sua própria versão e envie seu trabalho. Nada é mesclado nem enviado até você mandar.',
  regionLabel: 'Repositórios online deste projeto',
  errorTitle: 'Não foi possível carregar os repositórios online',
  empty: {
    title: 'Nenhum repositório online',
    description:
      'Adicione o original de onde este projeto veio para mesclar as novas versões, ou a sua própria cópia para enviar seu trabalho.',
  },
  add: {
    button: 'Adicionar um repositório',
    title: 'Adicionar um repositório online',
    description:
      'Para um repositório público basta o endereço. Para ler um privado, ou para enviar, escolha um segredo.',
    url: 'Endereço',
    urlHelp: 'O endereço https que você clonaria, como https://github.com/voce/seu-app.git',
    name: 'Nome',
    nameHelp: 'Como este projeto o chama. Se ficar vazio: o fim do endereço.',
    branch: 'Branch',
    secret: 'Entrar com',
    secretHelp:
      'Um token de acesso guardado nos segredos deste projeto. No GitHub: um token refinado para este repositório, com Contents em leitura e escrita.',
    noSecret: 'Nada (público, só leitura)',
    option: '{name}',
    noSecrets: 'Para enviar, primeiro adicione um token de acesso nos segredos deste projeto.',
    required: 'Preencha este campo.',
    notHttps: 'Use o endereço que começa com https://',
    submit: 'Adicionar repositório',
    failed: 'Não foi possível adicionar o repositório',
  },
  status: {
    unchecked: 'Ainda não verificado',
    current: 'Em dia',
    incoming: 'Novos lá: {count}',
    outgoing: 'Não enviados: {count}',
    conflicts: 'Conflitos',
    unrelated: 'Sem relação',
  },
  facts: {
    label: 'Sobre {name}',
    branch: 'Branch {branch}',
    readOnly: 'Só leitura',
    secret: 'Entra com {name}',
    checked: 'Verificado',
  },
  news: {
    show: 'O que há de novo',
    hide: 'Ocultar as novidades',
    more: 'E commits mais antigos: {count}',
  },
  actions: {
    check: 'Procurar mudanças',
    merge: 'Mesclar em {branch}',
    push: 'Enviar',
    remove: 'Remover {name}',
  },
  conflicts: {
    title: 'Você e {name} mudaram as mesmas linhas',
    body: 'Nada foi alterado. Um agente pode fazer esta mesclagem com você: ele mantém as mudanças da sua versão e pergunta quando os dois lados importam.',
    more: 'E outros arquivos: {count}',
    ask: 'Pedir a este chat',
    asked: 'Pedido no chat aberto',
    request:
      'Mescle a nova versão de {name} na minha versão. Ela já foi baixada: execute `git merge {ref}` (não precisa de rede). Há conflitos em: {files}. Mantenha as minhas mudanças e traga as deles; onde os dois mudaram a mesma coisa e um precisa ceder, mostre os dois e pergunte. Depois execute as verificações do projeto e faça o commit da mesclagem.',
  },
  unsaved: {
    title: 'Primeiro faça o commit das suas mudanças',
    body: 'A mesclagem muda arquivos com mudanças ainda sem commit: {files}',
  },
  unrelated: {
    title: 'Os dois não têm histórico em comum',
    body: 'O Git só mescla versões que saíram do mesmo repositório. Comece um projeto a partir de {name} e depois traga as suas mudanças.',
  },
  push: {
    title: 'Enviar para {name}?',
    description: 'Seus commits em {branch} vão para {url}. Quem pode ler esse repositório poderá lê-los.',
    confirm: 'Enviar',
    done: 'Enviado para {name}',
    failed: 'Não foi possível enviar',
  },
  remove: {
    title: 'Remover {name} deste projeto?',
    description: 'O repositório e tudo o que você já mesclou dele ficam como estão.',
    confirm: 'Remover',
    failed: 'Não foi possível remover o repositório',
  },
  merge: {
    done: '{name} mesclado',
    nothing: 'Nada novo para mesclar',
    failed: 'Não foi possível mesclar',
  },
  checkFailed: 'Não foi possível verificar o repositório',
} as const satisfies Translation<Catalog['onlineRepos']>;
