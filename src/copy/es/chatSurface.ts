/** Spanish: the `chatSurface` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const chatSurface = {
  view: {
    filter: 'Elegir qué muestra este chat',
    title: 'Mostrar en los chats',
    group: 'Mostrar',
    kind: {
      mine: 'Tus mensajes',
      replies: 'Respuestas',
      thinking: 'Razonamiento',
      tools: 'Llamadas a herramientas',
      work: 'Ediciones, comandos y subagentes',
    },
    note: 'Lo que espera tu respuesta siempre se muestra. Se aplica a todos los chats en este dispositivo.',
    showAll: 'Mostrar todo',
    jumpToMine: 'Ir a tu último mensaje',
  },
  message: {
    actions: 'Acciones del mensaje',
    fork: 'Bifurcar desde aquí',
    resend: 'Reenviar sin cambios',
    resendRunning: {
      title: '¿Detener y enviar esto otra vez?',
      description:
        'El agente sigue trabajando. Se detiene, el chat vuelve a antes de este mensaje y se envía de nuevo.',
      confirm: 'Detener y reenviar',
    },
    resendFrom: {
      title: '¿Volver a antes de este mensaje?',
      description:
        'Este mensaje y todo lo que sigue salen del chat, y luego tus palabras se envían en su lugar. Esos turnos cambiaron archivos: elige si los archivos también vuelven atrás.',
      confirm: 'Enviar',
    },
    you: 'Tú',
    agent: 'Agente',
    systemNote: 'Nota del supervisor (no es tu mensaje)',
    loopNote: 'Cuck Code: {note}',
    testsFollowed: 'Tests actualizados para seguir tu petición: {file} — {was} → {now}',
    interruptedByRestart:
      'Detenido: la aplicación se reinició (por una actualización) mientras se ejecutaba esta respuesta. Envía un mensaje para continuar.',
    turnFailed: 'El agente se detuvo con un error: {reason}',
    retry: 'Reintentar',
  },
  rewind: {
    action: 'Volver a antes de este turno',
    title: '¿Volver a antes de este turno?',
    description: 'Elige qué vuelve a como estaba antes de este turno.',
    whileRunning: 'Primero se detiene la respuesta que está en curso.',
    choices: 'Qué volver atrás',
    conversation: 'Solo la conversación',
    conversationHelp: 'Este turno y todos los posteriores salen del chat. Tus archivos se quedan como están.',
    both: 'La conversación y los archivos',
    bothHelp: 'El chat vuelve atrás y los archivos vuelven a como estaban antes de este turno.',
    files: 'Solo los archivos',
    filesHelp: 'Los archivos vuelven a como estaban antes de este turno. El chat se queda como está.',
    noCheckpoint: 'No disponible: este turno no guardó una copia de los archivos a la que volver.',
    confirm: 'Volver',
  },
} as const satisfies Translation<Catalog['chatSurface']>;
