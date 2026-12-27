/** Spanish: the `accounts` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const accounts = {
  data: '{value}',
  roles: { owner: 'Propietario', admin: 'Administrador', member: 'Miembro', guest: 'Invitado' },
  errors: {
    nameMissing: 'Escribe un nombre.',
    emailInvalid: 'Escribe una dirección de correo, como nombre@ejemplo.com.',
    passwordLength: 'Usa entre 8 y 200 caracteres.',
    mismatch: 'Las dos contraseñas no coinciden.',
    currentMissing: 'Escribe tu contraseña actual.',
  },
  people: {
    intro:
      'Todas las personas que pueden iniciar sesión en {appName}. Los administradores añaden personas, fijan sus contraseñas y crean organizaciones.',
    regionLabel: 'Personas de {appName}',
    listLabel: 'Personas',
    errorTitle: 'No se pudieron cargar las personas',
    empty: {
      title: 'Por ahora solo estás tú',
      description: 'Añade a las personas con las que trabajas. Cada una tiene su propia organización personal.',
    },
    add: 'Añadir persona',
    badges: { owner: 'Propietario', admin: 'Administrador', disabled: 'Desactivada', you: 'Tú' },
    methods: {
      password: 'Contraseña',
      passwordLabel: 'Inicia sesión con una contraseña',
      autohub: { one: 'AutoHUB', other: '{count} AutoHUB' },
      autohubLabel: { one: 'Inicia sesión a través de AutoHUB', other: 'Inicia sesión a través de {count} AutoHUB' },
    },
    hub: '{name} · AutoHUB',
    machines: {
      loading: 'Máquinas…',
      loadingLabel: 'Cargando sus máquinas',
      failed: 'No se pudieron cargar las máquinas',
      none: 'Sin máquinas',
      noneLabel: 'No tiene ninguna máquina asignada',
      admin: 'Todas las máquinas',
      adminLabel: 'Un administrador usa todas las máquinas',
      list: '{names}',
      listLabel: { one: 'Su máquina: {names}', other: 'Sus {count} máquinas: {names}' },
    },
    actions: {
      label: 'Acciones de la cuenta de {name}',
      resetPassword: 'Fijar una contraseña nueva…',
      makeAdmin: 'Hacer administrador…',
      removeAdmin: 'Quitar como administrador',
      disable: 'Desactivar…',
      enable: 'Activar',
    },
    addDialog: {
      title: 'Añadir una persona',
      description:
        'Inicia sesión con este correo y esta contraseña. Compártela por un medio seguro: podrá cambiarla en Ajustes.',
      name: 'Nombre',
      email: 'Correo',
      emailDescription: 'Inicia sesión con él.',
      password: 'Primera contraseña',
      passwordDescription: 'Al menos 8 caracteres.',
      confirm: 'Escribe la contraseña otra vez',
      admin: 'Administrador',
      adminDescription: 'Los administradores añaden y desactivan personas, fijan contraseñas y crean organizaciones.',
      submit: 'Añadir persona',
      taken: 'Alguien aquí ya inicia sesión con ese correo.',
    },
    resetDialog: {
      title: 'Contraseña nueva para {name}',
      description:
        '{name} iniciará sesión con ella a partir de ahora, y se cerrará su sesión en los demás dispositivos.',
      password: 'Contraseña nueva',
      confirm: 'Escríbela otra vez',
      submit: 'Fijar contraseña',
    },
    confirmDisable: {
      title: '¿Desactivar a {name}?',
      description:
        'No podrá iniciar sesión ni hacer nada hasta que se active de nuevo. Su trabajo y sus membresías se conservan.',
      confirm: 'Desactivar',
    },
    confirmAdmin: {
      title: '¿Hacer administrador a {name}?',
      description: 'Los administradores se ocupan de todo aquí: personas, contraseñas, organizaciones y esta máquina.',
      confirm: 'Hacer administrador',
    },
    done: {
      added: 'Se añadió a {name}',
      passwordSet: 'Contraseña nueva fijada para {name}',
      madeAdmin: '{name} ahora es administrador',
      removedAdmin: '{name} ya no es administrador',
      disabled: 'Se desactivó a {name}',
      enabled: 'Se activó a {name}',
    },
    failed: {
      add: 'No se añadió a la persona',
      change: 'No se cambió a {name}',
      password: 'No se fijó la contraseña',
    },
  },
  organization: {
    intro: 'Las personas que trabajan en {name} y lo que cada una puede hacer.',
    yourRole: 'Tu rol: {role}',
    regionLabel: 'Miembros de {name}',
    tableLabel: 'Miembros de {name} y sus roles',
    errorTitle: 'No se pudieron cargar los miembros',
    you: 'Tú · {email}',
    status: 'Estado',
    disabled: 'Desactivada',
    roleFor: 'Rol de {name}',
    actionsFor: 'Acciones de {name}',
    hub: {
      title: 'De {hub}',
      description:
        'Sus miembros vienen de AutoHUB: {hub} añade a las personas de este negocio, con su rol. A los miembros marcados De AutoHUB no se les puede quitar ni cambiar el rol aquí, porque AutoHUB lo desharía la próxima vez que envíe su directorio: cámbialos en AutoHUB. Puedes añadir a otras personas aquí a mano.',
      column: 'Origen',
      badge: 'De AutoHUB',
    },
    empty: {
      title: 'Aquí solo estás tú',
      description: 'Añade personas de {appName} para trabajar juntos en {name}.',
    },
    add: 'Añadir miembros',
    remove: 'Quitar de {organization}…',
    addDialog: {
      title: 'Añadir personas a {name}',
      description: 'Reciben el rol que elijas. No aparecen las personas desactivadas ni las que ya son miembros.',
      peopleLabel: 'Personas de {appName}',
      submit: 'Añadir',
    },
    confirmRemove: {
      title: '¿Quitar a {name} de {organization}?',
      description: 'Pierde el acceso al trabajo de {organization}. Su cuenta y su organización personal se conservan.',
      confirm: 'Quitar',
    },
    confirmOwner: {
      title: '¿Hacer a {name} propietario de {organization}?',
      description:
        'Los propietarios pueden hacerlo todo en {organization}, incluso dar y quitar el rol de propietario.',
      confirm: 'Hacer propietario',
    },
    done: {
      added: { one: 'Se añadió a {name} a {organization}', other: 'Se añadieron {count} personas a {organization}' },
      role: '{name} ahora es {role}',
      removed: 'Se quitó a {name} de {organization}',
    },
    failed: {
      add: 'No se añadió a nadie',
      role: 'No se cambió el rol de {name}',
      remove: 'No se quitó a {name}',
    },
    personal: {
      title: 'Estás en tu organización personal',
      description:
        'Aquí solo trabajas tú. Crea una organización para trabajar con otras personas y cambia a ella desde el menú de tu perfil.',
    },
    create: {
      action: 'Nueva organización',
      title: 'Nueva organización',
      description: 'Serás su propietario. Cambia a ella para añadir a sus miembros.',
      name: 'Nombre',
      submit: 'Crear organización',
      failed: 'No se creó la organización',
    },
    created: {
      title: '{name} está lista',
      description: 'Cambia a ella para añadir a sus miembros. La aplicación se recarga en ella.',
      confirm: 'Cambiar a {name}',
      cancel: 'Ahora no',
    },
  },
  password: {
    intro:
      'La contraseña con la que inicias sesión en {appName}. Al cambiarla se cierra tu sesión en tus otros dispositivos.',
    formLabel: 'Cambiar tu contraseña',
    current: 'Contraseña actual',
    password: 'Contraseña nueva',
    passwordDescription: 'Al menos 8 caracteres. Una frase corta es fácil de recordar y difícil de adivinar.',
    confirm: 'Escribe la contraseña nueva otra vez',
    submit: 'Cambiar contraseña',
    wrongCurrent: 'Esa no es tu contraseña actual.',
    changed: 'Se cambió tu contraseña',
    failed: 'No se cambió tu contraseña',
    setIntro:
      'Aún no tienes contraseña: AutoHUB inicia tu sesión. Crea una para iniciar sesión también en la app de escritorio y en tu red.',
    setFormLabel: 'Crear una contraseña',
    setSubmit: 'Crear contraseña',
    set: 'Se creó tu contraseña',
    setFailed: 'No se creó tu contraseña',
  },
  signIn: {
    intro:
      'Las formas en que inicias sesión en {appName}: tu contraseña y cada AutoHUB al que está vinculada tu cuenta.',
    regionLabel: 'Tus métodos de inicio de sesión',
    errorTitle: 'No se pudieron cargar tus métodos de inicio de sesión',
    password: { title: 'Contraseña', on: 'Creada', off: 'Sin crear' },
    autohub: {
      title: 'AutoHUB',
      intro: 'Al abrir {appName} dentro de un AutoHUB vinculado, se inicia tu sesión.',
      listLabel: 'AutoHUB vinculados',
      linked: 'Vinculado',
      created: 'Cuenta creada aquí',
      unlink: 'Desvincular',
      lastWayIn: 'Es tu única forma de entrar. Crea una contraseña antes de desvincularlo.',
      none: 'No hay ningún AutoHUB vinculado. Abre {appName} dentro de AutoHUB para vincular tu cuenta allí.',
      confirm: {
        title: '¿Desvincular {hubName}?',
        description:
          'Al abrir {appName} dentro de {hubName} ya no se iniciará tu sesión. Para vincularlo de nuevo, abre {appName} allí e inicia sesión con tu correo electrónico y tu contraseña.',
        confirm: 'Desvincular',
      },
      done: 'Se desvinculó {hubName}',
      failed: 'No se desvinculó {hubName}',
    },
  },
} as const satisfies Translation<Catalog['accounts']>;
