/** Portuguese: the `accounts` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const accounts = {
  data: '{value}',
  roles: { owner: 'Proprietário', admin: 'Administrador', member: 'Membro', guest: 'Convidado' },
  errors: {
    nameMissing: 'Digite um nome.',
    emailInvalid: 'Digite um endereço de e-mail, como nome@exemplo.com.',
    passwordLength: 'Use de 8 a 200 caracteres.',
    mismatch: 'As duas senhas não coincidem.',
    currentMissing: 'Digite sua senha atual.',
  },
  people: {
    intro:
      'Todas as pessoas que podem entrar no {appName}. Os administradores adicionam pessoas, definem suas senhas e criam organizações.',
    regionLabel: 'Pessoas do {appName}',
    listLabel: 'Pessoas',
    errorTitle: 'Não foi possível carregar as pessoas',
    empty: {
      title: 'Por enquanto, só você',
      description: 'Adicione as pessoas com quem você trabalha. Cada uma ganha uma organização pessoal própria.',
    },
    add: 'Adicionar pessoa',
    badges: { owner: 'Proprietário', admin: 'Administrador', disabled: 'Desativada', you: 'Você' },
    methods: {
      password: 'Senha',
      passwordLabel: 'Entra com uma senha',
      autohub: { one: 'AutoHUB', other: '{count} AutoHUBs' },
      autohubLabel: { one: 'Entra pelo AutoHUB', other: 'Entra por {count} AutoHUBs' },
    },
    hub: '{name} · AutoHUB',
    machines: {
      loading: 'Máquinas…',
      loadingLabel: 'Carregando as máquinas da pessoa',
      failed: 'Não foi possível carregar as máquinas',
      none: 'Sem máquinas',
      noneLabel: 'Nenhuma máquina está atribuída a ela',
      admin: 'Todas as máquinas',
      adminLabel: 'Um administrador usa todas as máquinas',
      list: '{names}',
      listLabel: { one: 'A máquina dela: {names}', other: 'As {count} máquinas dela: {names}' },
    },
    actions: {
      label: 'Ações da conta de {name}',
      resetPassword: 'Definir uma nova senha…',
      makeAdmin: 'Tornar administrador…',
      removeAdmin: 'Remover como administrador',
      disable: 'Desativar…',
      enable: 'Ativar',
    },
    addDialog: {
      title: 'Adicionar uma pessoa',
      description:
        'A pessoa entra com este e-mail e esta senha. Compartilhe a senha por um meio seguro: ela pode mudá-la em Configurações.',
      name: 'Nome',
      email: 'E-mail',
      emailDescription: 'A pessoa entra com ele.',
      password: 'Primeira senha',
      passwordDescription: 'Pelo menos 8 caracteres.',
      confirm: 'Digite a senha de novo',
      admin: 'Administrador',
      adminDescription: 'Os administradores adicionam e desativam pessoas, definem senhas e criam organizações.',
      submit: 'Adicionar pessoa',
      taken: 'Alguém aqui já entra com esse e-mail.',
    },
    resetDialog: {
      title: 'Nova senha para {name}',
      description: '{name} passa a entrar com ela, e a sessão termina em todos os outros dispositivos.',
      password: 'Nova senha',
      confirm: 'Digite de novo',
      submit: 'Definir senha',
    },
    confirmDisable: {
      title: 'Desativar {name}?',
      description:
        'A pessoa não pode entrar nem fazer nada até ser ativada de novo. O trabalho e as participações dela continuam.',
      confirm: 'Desativar',
    },
    confirmAdmin: {
      title: 'Tornar {name} administrador?',
      description: 'Os administradores cuidam de tudo aqui: pessoas, senhas, organizações e esta máquina.',
      confirm: 'Tornar administrador',
    },
    done: {
      added: '{name} foi adicionada',
      passwordSet: 'Nova senha definida para {name}',
      madeAdmin: '{name} agora é administrador',
      removedAdmin: '{name} não é mais administrador',
      disabled: '{name} foi desativada',
      enabled: '{name} foi ativada',
    },
    failed: {
      add: 'A pessoa não foi adicionada',
      change: '{name} não foi alterada',
      password: 'A senha não foi definida',
    },
  },
  organization: {
    intro: 'As pessoas que trabalham em {name} e o que cada uma pode fazer.',
    yourRole: 'Seu papel: {role}',
    regionLabel: 'Membros de {name}',
    tableLabel: 'Membros de {name} e seus papéis',
    errorTitle: 'Não foi possível carregar os membros',
    you: 'Você · {email}',
    status: 'Situação',
    disabled: 'Desativada',
    roleFor: 'Papel de {name}',
    actionsFor: 'Ações de {name}',
    hub: {
      title: 'De {hub}',
      description:
        'Os membros vêm do AutoHUB: {hub} adiciona as pessoas deste negócio, com a função delas. Membros marcados Do AutoHUB não podem ser removidos nem mudar de função aqui, porque o AutoHUB desfaria isso na próxima vez que enviar o diretório: mude-os no AutoHUB. Você pode adicionar outras pessoas aqui manualmente.',
      column: 'Origem',
      badge: 'Do AutoHUB',
    },
    empty: {
      title: 'Só você por aqui',
      description: 'Adicione pessoas do {appName} para trabalhar juntos em {name}.',
    },
    add: 'Adicionar membros',
    remove: 'Remover de {organization}…',
    addDialog: {
      title: 'Adicionar pessoas a {name}',
      description: 'Elas recebem o papel que você escolher. Pessoas desativadas ou que já são membros não aparecem.',
      peopleLabel: 'Pessoas do {appName}',
      submit: 'Adicionar',
    },
    confirmRemove: {
      title: 'Remover {name} de {organization}?',
      description:
        'A pessoa perde o acesso ao trabalho de {organization}. A conta e a organização pessoal dela continuam.',
      confirm: 'Remover',
    },
    confirmOwner: {
      title: 'Tornar {name} proprietário de {organization}?',
      description:
        'Os proprietários podem fazer tudo em {organization}, inclusive dar e tirar o papel de proprietário.',
      confirm: 'Tornar proprietário',
    },
    done: {
      added: {
        one: '{name} foi adicionada a {organization}',
        other: '{count} pessoas foram adicionadas a {organization}',
      },
      role: '{name} agora é {role}',
      removed: '{name} foi removida de {organization}',
    },
    failed: {
      add: 'Ninguém foi adicionado',
      role: 'O papel de {name} não foi alterado',
      remove: '{name} não foi removida',
    },
    personal: {
      title: 'Você está na sua organização pessoal',
      description:
        'Só você trabalha aqui. Crie uma organização para trabalhar com outras pessoas e mude para ela no menu do seu perfil.',
    },
    create: {
      action: 'Nova organização',
      title: 'Nova organização',
      description: 'Você será o proprietário. Mude para ela para adicionar os membros.',
      name: 'Nome',
      submit: 'Criar organização',
      failed: 'A organização não foi criada',
    },
    created: {
      title: '{name} está pronta',
      description: 'Mude para ela para adicionar os membros. O app é recarregado nela.',
      confirm: 'Mudar para {name}',
      cancel: 'Agora não',
    },
  },
  password: {
    intro: 'A senha com que você entra no {appName}. Ao mudá-la, sua sessão termina nos outros dispositivos.',
    formLabel: 'Mudar sua senha',
    current: 'Senha atual',
    password: 'Nova senha',
    passwordDescription: 'Pelo menos 8 caracteres. Uma frase curta é fácil de lembrar e difícil de adivinhar.',
    confirm: 'Digite a nova senha de novo',
    submit: 'Mudar senha',
    wrongCurrent: 'Essa não é sua senha atual.',
    changed: 'Sua senha foi alterada',
    failed: 'Sua senha não foi alterada',
    setIntro:
      'Você ainda não tem senha: o AutoHUB faz seu login. Crie uma para entrar também pelo app de desktop e na sua rede.',
    setFormLabel: 'Criar uma senha',
    setSubmit: 'Criar senha',
    set: 'Sua senha foi criada',
    setFailed: 'Sua senha não foi criada',
  },
  signIn: {
    intro: 'As formas como você entra no {appName}: sua senha e cada AutoHUB a que sua conta está vinculada.',
    regionLabel: 'Seus métodos de login',
    errorTitle: 'Não foi possível carregar seus métodos de login',
    password: { title: 'Senha', on: 'Criada', off: 'Não criada' },
    autohub: {
      title: 'AutoHUB',
      intro: 'Abrir o {appName} dentro de um AutoHUB vinculado faz seu login.',
      listLabel: 'AutoHUBs vinculados',
      linked: 'Vinculado',
      created: 'Conta criada aqui',
      unlink: 'Desvincular',
      lastWayIn: 'Esta é sua única forma de entrar. Crie uma senha antes de desvinculá-lo.',
      none: 'Nenhum AutoHUB está vinculado. Abra o {appName} dentro do AutoHUB para vincular sua conta lá.',
      confirm: {
        title: 'Desvincular {hubName}?',
        description:
          'Abrir o {appName} dentro de {hubName} não fará mais seu login. Para vincular de novo, abra o {appName} lá e entre com seu e-mail e sua senha.',
        confirm: 'Desvincular',
      },
      done: '{hubName} foi desvinculado',
      failed: '{hubName} não foi desvinculado',
    },
  },
} as const satisfies Translation<Catalog['accounts']>;
