/** Spanish: the `errors` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const errors = {
  title: 'Algo salió mal',
  retry: 'Intentar de nuevo',
  details: 'Detalles',
  requestId: 'ID de la solicitud: {requestId}',
  code: {
    network: 'Parece que no tienes conexión. Revisa tu conexión e inténtalo de nuevo.',
    timeout: 'La solicitud tardó demasiado. Inténtalo de nuevo.',
    unauthorized: 'Tu sesión ha caducado. Vuelve a iniciar sesión.',
    forbidden: 'No tienes acceso a esto.',
    not_found: 'No se encontró este elemento.',
    conflict: 'Esto cambió en otro lugar. Recarga e inténtalo de nuevo.',
    rate_limited: 'Demasiadas solicitudes. Espera un momento e inténtalo de nuevo.',
    validation: 'Parte de la información no es válida.',
    server: 'El servidor tuvo un problema. Inténtalo de nuevo.',
    unavailable: 'El servicio no está disponible temporalmente.',
    stream_interrupted: 'La respuesta se interrumpió.',
    cancelled: 'Se canceló la solicitud.',
    unknown: 'Ocurrió un error inesperado.',
    limit_reached: 'Has alcanzado el límite de tu plan. Mejora tu plan para continuar.',
    quota_exceeded: 'No queda espacio para más. Elimina algo primero y vuelve a intentarlo.',
    reauth_required: 'Confirma que eres tú para continuar.',
    signed_out: 'Se cerró tu sesión en el servidor donde trabaja esto. Vuelve a iniciar sesión para seguir.',
    certificate_changed:
      'El servidor presentó un certificado distinto, así que no se envió nada. Comprueba su nueva huella.',
    engine_unreachable: 'El motor de la app no responde. Comprueba que esté en marcha e inténtalo de nuevo.',
    model_unavailable:
      'El modelo que elegiste no pudo responder y no se usó ningún otro en su lugar. Elige otro modelo y pulsa Reintentar.',
    spend_paused:
      'El gasto en IA está en pausa para tu organización (saltó el disyuntor de gasto). Un administrador puede reanudarlo en la pestaña Gastos, o elige un modelo local para este chat.',
    session_in_terminal: 'Este chat está abierto en la terminal. Cierra la sesión de terminal para chatear aquí.',
    reply_running:
      'Todavía se está escribiendo una respuesta aquí. Espera a que termine, o detenla, y vuelve a intentarlo.',
    ssh_host_key_changed: 'La máquina presentó una clave de host distinta de la fijada, así que no se confió en ella.',
    ssh_auth_failed: 'La máquina rechazó la clave. Pon la clave pública en el authorized_keys de la cuenta.',
    ssh_credential_refused:
      'No se pudo leer la clave privada. Comprueba que sea una clave OpenSSH y su frase de contraseña.',
    ssh_unreachable: 'No se pudo llegar a la máquina en ese host y puerto.',
    ssh_timeout: 'La máquina no respondió a tiempo.',
    ssh_no_sftp: 'La máquina no ofrece SFTP, que necesitan las herramientas de archivos del agente.',
    ssh_not_posix: 'La máquina no tiene un shell POSIX (las máquinas Windows no son compatibles).',
    ssh_no_folder: 'La carpeta no está en la máquina, o su cuenta no puede abrirla.',
  },
} as const satisfies Translation<Catalog['errors']>;
