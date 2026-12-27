/** Portuguese: the `sshTargets` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const sshTargets = {
  label: 'Rede',
  title: 'Destinos SSH',
  intro:
    'Dispositivos sem agente (roteadores, NAS, hipervisores), alcançados por SSH através de uma das suas máquinas pareadas. A chave de acesso é um dos segredos deste projeto: o agente nunca a vê. Leituras rodam sem perguntar; cada escrita pergunta a uma pessoa quando o agente trabalha em Auto.',
  regionLabel: 'Destinos SSH e seus empréstimos',
  errorTitle: 'Não foi possível carregar os destinos SSH',
  empty: {
    title: 'Nenhum destino SSH',
    description:
      'Adicione um dispositivo para que as sessões deste projeto rodem comandos nele através de uma máquina pareada.',
  },
  hidden: 'Destinos que você não pode usar: {count}',
  add: {
    button: 'Adicionar um destino',
    title: 'Adicionar um destino SSH',
    description:
      'A máquina que você escolher se conecta ao dispositivo. Escaneie a chave de host e confira a impressão digital no próprio dispositivo antes de fixá-la.',
    name: 'Nome',
    host: 'Nome do host ou endereço',
    port: 'Porta',
    username: 'Nome de usuário',
    credential: 'Chave de acesso (um segredo do projeto)',
    credentialHelp: 'Uma chave privada OpenSSH guardada nos segredos deste projeto.',
    noSecrets: 'Primeiro adicione a chave privada em Segredos.',
    machine: 'Através de',
    noMachines: 'Primeiro pareie uma máquina e tenha Direct nela.',
    root: 'Pasta nessa máquina',
    rootHelp: 'Uma das pastas com que o worker da máquina foi iniciado.',
    reads: 'Comandos de leitura',
    readsHelp:
      'Inícios de comandos que só olham, separados por vírgulas (show, uptime, zpool status). Todo o resto é uma escrita.',
    hostKey: 'Chave de host',
    hostKeyHelp: 'Escolha uma chave escaneada ou cole a chave pública de host do dispositivo.',
    scan: 'Escanear a chave de host',
    scanned: '{type} {fingerprint}',
    option: '{name}',
    noKeys: 'A máquina não encontrou nenhuma chave de host ali.',
    required: 'Preencha este campo.',
    submit: 'Adicionar destino',
    failed: 'Não foi possível adicionar o destino',
    scanFailed: 'Não foi possível escanear a chave de host',
  },
  badge: {
    yours: 'Seu',
    online: 'Worker online',
    offline: 'Worker offline',
    off: 'Desligado',
  },
  details: {
    address: '{user} em {host}, porta {port}',
    via: 'Através de {machine}, em {root}',
    credential: 'Entra com o segredo {name}',
    hostKey: 'Chave de host fixada: {fingerprint}',
    reads: 'Leituras: {commands}',
    noReads: 'Sem comandos de leitura: todo comando é uma escrita.',
  },
  level: {
    label: 'Você pode: {level}',
    none: 'nada',
    read: 'ler',
    write: 'ler e escrever',
  },
  reason: {
    disabled: 'está desligado',
    owner: 'você o adicionou',
    granted: 'uma regra lhe dá isso',
    no_rule: 'nenhuma regra inclui você',
    denied: 'uma regra nega mais',
  },
  onOff: {
    label: 'Ligado',
    description: 'Desligar encerra na hora todos os empréstimos, e ninguém pode usá-lo até ser ligado de novo.',
    failed: 'Não foi possível alterar o destino',
  },
  leases: {
    title: 'Em uso',
    none: 'Ninguém está usando.',
    item: '{purpose} · {level} · até {until}',
    session: 'sessão do agente',
    yours: 'Seu',
    endLabel: 'Encerrar o empréstimo “{purpose}”',
    failed: 'Não foi possível encerrar o empréstimo',
  },
  kill: {
    button: 'Parar tudo',
    title: 'Parar tudo em {target}?',
    description: 'Todos os empréstimos que você pode encerrar terminam agora, e os comandos que rodam param.',
    confirm: 'Parar tudo',
    done: 'Empréstimos encerrados: {count}',
    failed: 'Não foi possível parar os empréstimos',
  },
} as const satisfies Translation<Catalog['sshTargets']>;
