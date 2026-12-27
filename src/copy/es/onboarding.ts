/** Spanish: the `onboarding` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const onboarding = {
  title: 'Te damos la bienvenida a {appName}',
  description:
    'Crea la cuenta de administración de este {appName}. Quien administra se encarga de todo aquí: proyectos, máquinas, personas y ajustes.',
  detail: 'Esto se hace una sola vez. La primera cuenta que se cree aquí será la de administración.',
  form: {
    label: 'Crear la cuenta de administración',
    displayName: 'Tu nombre',
    displayNameDescription: 'Aparece en tu perfil y junto a lo que haces.',
    email: 'Correo electrónico',
    emailDescription: 'Con él inicias sesión.',
    password: 'Contraseña',
    passwordDescription: 'Al menos 8 caracteres. Una frase corta es fácil de recordar y difícil de adivinar.',
    confirm: 'Escribe la contraseña de nuevo',
    submit: 'Crear cuenta de administración',
  },
  errors: {
    displayNameMissing: 'Escribe tu nombre.',
    emailInvalid: 'Escribe un correo electrónico, como nombre@ejemplo.com.',
    passwordLength: 'Usa entre 8 y 200 caracteres.',
    mismatch: 'Las dos contraseñas no coinciden.',
    taken: 'Este {appName} ya tiene una cuenta de administración, así que no hay nada que configurar aquí.',
  },
  taken: {
    action: 'Continuar',
  },
  done: {
    title: 'Todo listo',
    description:
      'Administras este {appName} y has iniciado sesión como {email}. Guarda tu contraseña en un lugar seguro: es tu forma de volver a entrar.',
    action: 'Abrir {appName}',
  },
} as const satisfies Translation<Catalog['onboarding']>;
