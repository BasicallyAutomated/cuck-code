/**
 * Voice mode's entry for a chat view (capability `media.voiceMode`): `open` (absent where it is off, where it does
 * not apply, or where the platform cannot stream from the microphone: then the composer shows no voice button) and
 * the `layer` to render, which lazy-loads the voice view only once it opens (./VoiceModeLayer.tsx). Read in this one
 * place, so the switch folds the whole of voice mode out of the build.
 */
import { useCallback, useState, type ReactNode } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { Id, VoiceSessionSummary } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { VoiceModeLayer } from './VoiceModeLayer.tsx';

export interface VoiceModeEntry {
  readonly open?: () => void;
  readonly layer: ReactNode;
}

export interface VoiceModeOptions {
  /** False where voice mode does not apply (a messenger conversation). Default true. */
  readonly available?: boolean;
  /** Test seam: the switch (default: `media.voiceMode`). */
  readonly enabled?: boolean;
}

export function useVoiceMode(
  conversationId: Id | null,
  onEnded: (summary: VoiceSessionSummary | null) => void,
  { available = true, enabled = CAPABILITIES.media.voiceMode }: VoiceModeOptions = {},
): VoiceModeEntry {
  const { platform } = useServices();
  const [active, setActive] = useState(false);
  // Stable: the composer is memoized on its props.
  const open = useCallback(() => {
    setActive(true);
  }, []);
  if (!enabled || !available || platform.voiceStream === undefined) return { layer: null };
  return {
    open,
    layer: active ? (
      <VoiceModeLayer
        conversationId={conversationId}
        onEnded={(summary) => {
          setActive(false);
          onEnded(summary);
        }}
      />
    ) : null,
  };
}
