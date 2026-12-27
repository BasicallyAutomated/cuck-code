/** Portuguese: the `native` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const native = {
  microphoneUsage: '{appName} usa o microfone para gravar as mensagens de voz que você envia.',
  microphoneUsageTalk:
    '{appName} usa o microfone somente enquanto você fala: em conversas por voz, em chamadas e em mensagens de voz.',
  cameraUsage: '{appName} usa a câmera somente durante as chamadas de vídeo de que você participa.',
} as const satisfies Translation<Catalog['native']>;
