/** Spanish: the `sshTargets` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const sshTargets = {
  label: 'Red',
  title: 'Destinos SSH',
  intro:
    'Dispositivos sin agente (routers, NAS, hipervisores), a los que se llega por SSH a través de una de tus máquinas vinculadas. La clave de acceso es uno de los secretos de este proyecto: el agente nunca la ve. Las lecturas se ejecutan sin preguntar; cada escritura le pregunta a una persona cuando el agente trabaja en Auto.',
  regionLabel: 'Destinos SSH y sus préstamos',
  errorTitle: 'No se pudieron cargar los destinos SSH',
  empty: {
    title: 'No hay destinos SSH',
    description:
      'Agrega un dispositivo para que las sesiones de este proyecto ejecuten comandos en él a través de una máquina vinculada.',
  },
  hidden: 'Destinos que no puedes usar: {count}',
  add: {
    button: 'Agregar un destino',
    title: 'Agregar un destino SSH',
    description:
      'La máquina que elijas se conecta al dispositivo. Escanea su clave de host y compara la huella con el propio dispositivo antes de fijarla.',
    name: 'Nombre',
    host: 'Nombre de host o dirección',
    port: 'Puerto',
    username: 'Nombre de usuario',
    credential: 'Clave de acceso (un secreto del proyecto)',
    credentialHelp: 'Una clave privada de OpenSSH guardada en los secretos de este proyecto.',
    noSecrets: 'Primero agrega la clave privada en Secretos.',
    machine: 'A través de',
    noMachines: 'Primero vincula una máquina y ten Direct en ella.',
    root: 'Carpeta en esa máquina',
    rootHelp: 'Una de las carpetas con las que se inició el worker de la máquina.',
    reads: 'Comandos de lectura',
    readsHelp:
      'Inicios de comandos que solo miran, separados por comas (show, uptime, zpool status). Todo lo demás es una escritura.',
    hostKey: 'Clave de host',
    hostKeyHelp: 'Elige una clave escaneada o pega la clave pública de host del dispositivo.',
    scan: 'Escanear la clave de host',
    scanned: '{type} {fingerprint}',
    option: '{name}',
    noKeys: 'La máquina no encontró ninguna clave de host allí.',
    required: 'Completa este campo.',
    submit: 'Agregar destino',
    failed: 'No se pudo agregar el destino',
    scanFailed: 'No se pudo escanear la clave de host',
  },
  badge: {
    yours: 'Tuyo',
    online: 'Worker en línea',
    offline: 'Worker sin conexión',
    off: 'Apagado',
  },
  details: {
    address: '{user} en {host}, puerto {port}',
    via: 'A través de {machine}, en {root}',
    credential: 'Inicia sesión con el secreto {name}',
    hostKey: 'Clave de host fijada: {fingerprint}',
    reads: 'Lecturas: {commands}',
    noReads: 'Sin comandos de lectura: todo comando es una escritura.',
  },
  level: {
    label: 'Puedes: {level}',
    none: 'nada',
    read: 'leer',
    write: 'leer y escribir',
  },
  reason: {
    disabled: 'está apagado',
    owner: 'tú lo agregaste',
    granted: 'una regla te lo da',
    no_rule: 'ninguna regla te incluye',
    denied: 'una regla niega más',
  },
  onOff: {
    label: 'Encendido',
    description:
      'Apagarlo termina al instante todos los préstamos, y nadie puede usarlo hasta que vuelva a encenderse.',
    failed: 'No se pudo cambiar el destino',
  },
  leases: {
    title: 'En uso',
    none: 'Nadie lo está usando.',
    item: '{purpose} · {level} · hasta {until}',
    session: 'sesión del agente',
    yours: 'Tuyo',
    endLabel: 'Terminar el préstamo «{purpose}»',
    failed: 'No se pudo terminar el préstamo',
  },
  kill: {
    button: 'Detener todo',
    title: '¿Detener todo en {target}?',
    description: 'Todos los préstamos que puedes terminar terminan ahora, y los comandos que ejecutan se detienen.',
    confirm: 'Detener todo',
    done: 'Préstamos terminados: {count}',
    failed: 'No se pudieron detener los préstamos',
  },
} as const satisfies Translation<Catalog['sshTargets']>;
