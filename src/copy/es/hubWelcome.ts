/** Spanish: the `hubWelcome` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const hubWelcome = {
  checking: 'Abriendo {appName}',
  checkingLabel: 'Comprobando tu cuenta…',
  regionLabel: 'Tu cuenta de {appName}',
  errorTitle: 'No pudimos comprobar tu cuenta',
  title: 'Te damos la bienvenida a {appName}, {name}',
  titleUnnamed: 'Te damos la bienvenida a {appName}',
  description: 'Abriste {appName} desde {hubName} en AutoHUB. Elige cómo quieres usarlo.',
  or: 'o',
  create: {
    title: 'Crear mi cuenta de {appName}',
    description:
      'Una cuenta nueva hecha con tu perfil de AutoHUB. AutoHUB inicia tu sesión, así que no hay contraseña que recordar. Puedes añadir una más tarde en Ajustes.',
    detailsLabel: 'Tu cuenta nueva',
    name: 'Nombre',
    email: 'Correo electrónico',
    noEmail: 'Ninguno',
    action: 'Crear mi cuenta',
    taken: '{email} ya tiene una cuenta de {appName}. Si es tuya, vincúlala abajo.',
    takenFrom:
      'Esta dirección ya tiene una cuenta de {appName}, creada desde {hub}. Abre {appName} desde {hub}, establece una contraseña en Ajustes › Métodos de inicio de sesión y luego vuelve para vincularla aquí.',
    noEmailReason:
      'AutoHUB no compartió ningún correo electrónico tuyo, así que aquí no se puede crear una cuenta nueva. Si ya tienes una cuenta, vincúlala abajo.',
    failed: 'No se creó tu cuenta',
  },
  link: {
    title: 'Ya tengo una cuenta',
    description:
      'Inicia sesión una vez con el correo electrónico y la contraseña de tu cuenta de {appName}. A partir de entonces, AutoHUB inicia tu sesión.',
    formLabel: 'Vincular tu cuenta de {appName}',
    email: 'Correo electrónico',
    password: 'Contraseña',
    action: 'Vincular y continuar',
    wrong: 'El correo electrónico o la contraseña no son correctos.',
    lockedOut: 'Demasiados intentos. Espera un minuto y vuelve a intentarlo.',
    alreadyLinked: 'Esa cuenta ya está vinculada a otra persona en este AutoHUB.',
    failed: 'No se vinculó tu cuenta',
    errors: {
      emailInvalid: 'Escribe un correo electrónico, como nombre@ejemplo.com.',
      passwordMissing: 'Escribe tu contraseña.',
    },
  },
} as const satisfies Translation<Catalog['hubWelcome']>;
