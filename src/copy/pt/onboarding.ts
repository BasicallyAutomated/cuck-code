/** Portuguese: the `onboarding` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const onboarding = {
  title: 'Boas-vindas ao {appName}',
  description:
    'Crie a conta de administrador deste {appName}. O administrador cuida de tudo aqui: projetos, máquinas, pessoas e configurações.',
  detail: 'Isso acontece uma vez só. A primeira conta criada aqui vira a de administrador.',
  form: {
    label: 'Criar a conta de administrador',
    displayName: 'Seu nome',
    displayNameDescription: 'Aparece no seu perfil e ao lado do que você faz.',
    email: 'E-mail',
    emailDescription: 'Você entra com ele.',
    password: 'Senha',
    passwordDescription: 'Pelo menos 8 caracteres. Uma frase curta é fácil de lembrar e difícil de adivinhar.',
    confirm: 'Digite a senha de novo',
    submit: 'Criar conta de administrador',
  },
  errors: {
    displayNameMissing: 'Digite seu nome.',
    emailInvalid: 'Digite um e-mail, como nome@exemplo.com.',
    passwordLength: 'Use de 8 a 200 caracteres.',
    mismatch: 'As duas senhas não coincidem.',
    taken: 'Este {appName} já tem uma conta de administrador, então não há nada para configurar aqui.',
  },
  taken: {
    action: 'Continuar',
  },
  done: {
    title: 'Tudo pronto',
    description:
      'Você é o administrador deste {appName}, conectado como {email}. Guarde sua senha em um lugar seguro: é com ela que você volta a entrar.',
    action: 'Abrir {appName}',
  },
} as const satisfies Translation<Catalog['onboarding']>;
