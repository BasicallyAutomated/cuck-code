/** Spanish: the `onlineRepos` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const onlineRepos = {
  label: 'En línea',
  title: 'Repositorios en línea',
  intro:
    'Conecta este proyecto con repositorios de GitHub, GitLab o cualquier servidor Git. Mira qué hay de nuevo, intégralo en tu propia versión y envía tu trabajo. Nada se integra ni se envía hasta que tú lo digas.',
  regionLabel: 'Repositorios en línea de este proyecto',
  errorTitle: 'No se pudieron cargar los repositorios en línea',
  empty: {
    title: 'No hay repositorios en línea',
    description:
      'Agrega el original del que salió este proyecto para integrar sus versiones nuevas, o tu propia copia para enviar tu trabajo.',
  },
  add: {
    button: 'Agregar un repositorio',
    title: 'Agregar un repositorio en línea',
    description:
      'Para un repositorio público basta su dirección. Para leer uno privado, o para enviar, elige un secreto.',
    url: 'Dirección',
    urlHelp: 'La dirección https que clonarías, como https://github.com/tu-usuario/tu-app.git',
    name: 'Nombre',
    nameHelp: 'Cómo lo llama este proyecto. Si lo dejas vacío: el final de su dirección.',
    branch: 'Rama',
    secret: 'Iniciar sesión con',
    secretHelp:
      'Un token de acceso guardado en los secretos de este proyecto. En GitHub: un token de permisos específicos para este repositorio, con Contents en lectura y escritura.',
    noSecret: 'Nada (público, solo lectura)',
    option: '{name}',
    noSecrets: 'Para enviar, primero agrega un token de acceso en los secretos de este proyecto.',
    required: 'Completa este campo.',
    notHttps: 'Usa la dirección que empieza por https://',
    submit: 'Agregar repositorio',
    failed: 'No se pudo agregar el repositorio',
  },
  status: {
    unchecked: 'Sin comprobar',
    current: 'Al día',
    incoming: 'Nuevos allí: {count}',
    outgoing: 'Sin enviar: {count}',
    conflicts: 'Conflictos',
    unrelated: 'Sin relación',
  },
  facts: {
    label: 'Sobre {name}',
    branch: 'Rama {branch}',
    readOnly: 'Solo lectura',
    secret: 'Inicia sesión con {name}',
    checked: 'Comprobado',
  },
  news: {
    show: 'Qué hay de nuevo',
    hide: 'Ocultar las novedades',
    more: 'Y commits anteriores: {count}',
  },
  actions: {
    check: 'Buscar cambios',
    merge: 'Integrar en {branch}',
    push: 'Enviar',
    remove: 'Quitar {name}',
  },
  conflicts: {
    title: 'Tú y {name} cambiaron las mismas líneas',
    body: 'No se cambió nada. Un agente puede hacer esta integración contigo: conserva los cambios de tu versión y pregunta cuando importan los dos lados.',
    more: 'Y otros archivos: {count}',
    ask: 'Pedírselo a este chat',
    asked: 'Pedido en el chat abierto',
    request:
      'Integra la versión nueva de {name} en mi versión. Ya está descargada: ejecuta `git merge {ref}` (no hace falta la red). Hay conflictos en: {files}. Conserva mis cambios e incorpora los suyos; donde los dos cambiaron lo mismo y uno debe ceder, muéstrame ambos y pregunta. Después ejecuta las comprobaciones del proyecto y confirma la integración.',
  },
  unsaved: {
    title: 'Primero confirma tus cambios',
    body: 'La integración cambia archivos con cambios que no has confirmado: {files}',
  },
  unrelated: {
    title: 'No comparten historia',
    body: 'Git solo integra versiones que salieron del mismo repositorio. Empieza un proyecto desde {name} y luego lleva tus cambios.',
  },
  push: {
    title: '¿Enviar a {name}?',
    description: 'Tus commits de {branch} van a {url}. Quien pueda leer ese repositorio podrá leerlos.',
    confirm: 'Enviar',
    done: 'Enviado a {name}',
    failed: 'No se pudo enviar',
  },
  remove: {
    title: '¿Quitar {name} de este proyecto?',
    description: 'El repositorio y todo lo que ya integraste de él se quedan como están.',
    confirm: 'Quitar',
    failed: 'No se pudo quitar el repositorio',
  },
  merge: {
    done: '{name} integrado',
    nothing: 'No hay nada nuevo que integrar',
    failed: 'No se pudo integrar',
  },
  checkFailed: 'No se pudo comprobar el repositorio',
} as const satisfies Translation<Catalog['onlineRepos']>;
