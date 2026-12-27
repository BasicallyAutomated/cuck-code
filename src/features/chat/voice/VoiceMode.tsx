/**
 * Voice mode's view (capability `media.voiceMode`; lazy-loaded when it opens): the library's VoiceStage over a
 * VoiceSessionController (./voice-session.ts). Composition only: the talk controls (the mode switch, then the
 * PushToTalkButton or, hands-free, a Mute toggle), the SpeechControls (pause, speed, voice), a Callout when the
 * microphone is refused or the session fails. Ending saves nothing more: the server kept every finished turn in
 * the conversation, and `onEnded` hears what it saved.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Id, VoiceSessionSummary } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { t } from '../../../copy/index.ts';
import { Callout, IconButton, PushToTalkButton, SegmentedControl, SpeechControls, VoiceStage } from '@cuckcode/ui';
import { activityOf, VOICE_RATES, VoiceSessionController, type VoiceTalkMode } from './voice-session.ts';

export interface VoiceModeProps {
  /** The conversation to talk in (null: the server starts one). */
  readonly conversationId: Id | null;
  /** The conversation ended; `summary` is null when it never started. */
  readonly onEnded: (summary: VoiceSessionSummary | null) => void;
}

export function VoiceMode({ conversationId, onEnded }: VoiceModeProps) {
  const { api, platform } = useServices();
  const [controller] = useState(() => new VoiceSessionController({ api, platform }));

  // Starts on mount, ends on unmount (StrictMode's second run starts the same controller again, cleanly).
  useEffect(() => {
    void controller.start(conversationId);
    return () => {
      void controller.end();
    };
  }, [controller, conversationId]);

  return <VoiceView controller={controller} onEnded={onEnded} />;
}

function VoiceView({
  controller,
  onEnded,
}: {
  readonly controller: VoiceSessionController;
  readonly onEnded: VoiceModeProps['onEnded'];
}) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const [open, setOpen] = useState(true);

  const end = (): void => {
    setOpen(false);
    void controller.end().then(onEnded);
  };

  const activity = activityOf(snapshot);
  const hint =
    activity === 'speaking'
      ? t('chat.voice.hint.interrupt')
      : snapshot.mode === 'push'
        ? t('chat.voice.hint.push')
        : snapshot.muted
          ? t('chat.voice.muted')
          : t('chat.voice.hint.handsFree');
  const notice =
    snapshot.phase === 'refused' ? (
      <Callout tone="warning">{t('chat.voice.refused')}</Callout>
    ) : snapshot.phase === 'failed' || snapshot.errorCode !== null ? (
      <Callout tone="danger">
        {t('chat.voice.failed', { reason: t(`errors.code.${snapshot.errorCode ?? 'unknown'}`) })}
      </Callout>
    ) : !snapshot.audible ? (
      <Callout tone="neutral">{t('chat.voice.silent')}</Callout>
    ) : undefined;
  const ready = snapshot.phase === 'ready';

  return (
    <VoiceStage
      open={open}
      onEnd={end}
      title={t('chat.voice.title')}
      activity={activity}
      level={controller.level}
      hint={hint}
      turns={snapshot.turns}
      transcriptLabel={t('chat.voice.transcript')}
      transcriptEmpty={t('chat.voice.empty')}
      {...(notice === undefined ? {} : { notice })}
      controls={
        <>
          <SegmentedControl<VoiceTalkMode>
            label={t('chat.voice.mode')}
            value={snapshot.mode}
            options={[
              { value: 'push', label: t('chat.voice.push') },
              { value: 'handsfree', label: t('chat.voice.handsFree') },
            ]}
            onChange={(mode) => {
              controller.setMode(mode);
            }}
          />
          {snapshot.mode === 'push' ? (
            <PushToTalkButton
              label={t('chat.voice.hold')}
              activeLabel={t('chat.voice.release')}
              active={snapshot.talking}
              disabled={!ready}
              level={controller.level}
              onPressStart={() => {
                controller.pressStart();
              }}
              onPressEnd={(cancelled) => {
                controller.pressEnd(cancelled);
              }}
            />
          ) : (
            <IconButton
              icon={snapshot.muted ? 'micOff' : 'mic'}
              label={snapshot.muted ? t('chat.voice.unmute') : t('chat.voice.mute')}
              pressed={snapshot.muted}
              size="lg"
              variant="secondary"
              disabled={!ready}
              onClick={() => {
                controller.setMuted(!snapshot.muted);
              }}
            />
          )}
        </>
      }
      playback={
        snapshot.audible ? (
          <SpeechControls
            paused={snapshot.paused}
            onPausedChange={(paused) => {
              controller.setPaused(paused);
            }}
            rate={snapshot.rate}
            rates={VOICE_RATES}
            onRateChange={(rate) => {
              controller.setRate(rate);
            }}
            voices={snapshot.voices.map((voice) => ({
              id: voice.id,
              label: t('chat.voice.voiceName', { name: voice.name }),
            }))}
            {...(snapshot.voiceId === null ? {} : { voice: snapshot.voiceId })}
            onVoiceChange={(voiceId) => {
              controller.setVoice(voiceId);
            }}
            idle={snapshot.server !== 'speaking'}
          />
        ) : undefined
      }
    />
  );
}
