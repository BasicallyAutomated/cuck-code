/** Voice mode, lazy-loaded the first time it opens (its code is never in the chat's own chunk). */
import { lazy, Suspense } from 'react';
import type { VoiceModeProps } from './VoiceMode.tsx';

const VoiceMode = lazy(() => import('./VoiceMode.tsx').then((module) => ({ default: module.VoiceMode })));

export function VoiceModeLayer(props: VoiceModeProps) {
  return (
    <Suspense fallback={null}>
      <VoiceMode {...props} />
    </Suspense>
  );
}
