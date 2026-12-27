/** Spanish: the `native` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const native = {
  microphoneUsage: '{appName} usa el micrófono para grabar los mensajes de voz que envías.',
  microphoneUsageTalk:
    '{appName} usa el micrófono solo mientras hablas: en conversaciones de voz, en llamadas y en mensajes de voz.',
  cameraUsage: '{appName} usa la cámara solo durante las videollamadas a las que te unes.',
} as const satisfies Translation<Catalog['native']>;
