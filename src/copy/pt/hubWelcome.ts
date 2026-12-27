/** Portuguese: the `hubWelcome` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const hubWelcome = {
  checking: 'Abrindo o {appName}',
  checkingLabel: 'Verificando sua conta…',
  regionLabel: 'Sua conta do {appName}',
  errorTitle: 'Não foi possível verificar sua conta',
  title: 'Boas-vindas ao {appName}, {name}',
  titleUnnamed: 'Boas-vindas ao {appName}',
  description: 'Você abriu o {appName} a partir de {hubName} no AutoHUB. Escolha como quer usá-lo.',
  or: 'ou',
  create: {
    title: 'Criar minha conta do {appName}',
    description:
      'Uma conta nova feita com seu perfil do AutoHUB. O AutoHUB faz seu login, então não há senha para lembrar. Você pode adicionar uma depois em Configurações.',
    detailsLabel: 'Sua conta nova',
    name: 'Nome',
    email: 'E-mail',
    noEmail: 'Nenhum',
    action: 'Criar minha conta',
    taken: '{email} já tem uma conta do {appName}. Se for sua, vincule-a abaixo.',
    takenFrom:
      'Este endereço já tem uma conta do {appName}, criada a partir de {hub}. Abra o {appName} a partir de {hub}, defina uma senha em Configurações › Métodos de login e depois volte para vinculá-la aqui.',
    noEmailReason:
      'O AutoHUB não compartilhou nenhum e-mail seu, então não é possível criar uma conta nova aqui. Se você já tem uma conta, vincule-a abaixo.',
    failed: 'Sua conta não foi criada',
  },
  link: {
    title: 'Já tenho uma conta',
    description:
      'Entre uma vez com o e-mail e a senha da sua conta do {appName}. A partir daí, o AutoHUB faz seu login.',
    formLabel: 'Vincular sua conta do {appName}',
    email: 'E-mail',
    password: 'Senha',
    action: 'Vincular e continuar',
    wrong: 'O e-mail ou a senha não estão certos.',
    lockedOut: 'Tentativas demais. Espere um minuto e tente de novo.',
    alreadyLinked: 'Essa conta já está vinculada a outra pessoa neste AutoHUB.',
    failed: 'Sua conta não foi vinculada',
    errors: {
      emailInvalid: 'Digite um endereço de e-mail, como nome@exemplo.com.',
      passwordMissing: 'Digite sua senha.',
    },
  },
} as const satisfies Translation<Catalog['hubWelcome']>;
