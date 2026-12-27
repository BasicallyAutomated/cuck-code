/**
 * A chat's voice on screen (capability `media.sessionVoice`, ./use-chat-voice.ts): the microphone in the composer
 * line (`ChatVoiceMic`, beside the options and Send) and the voice bar above the composer (`ChatVoiceBar`, the chat
 * kit's VoiceBar) while voice is open. The same two in every chat: the Code tab's desk, its phone and its projectless
 * chats. Both render nothing where voice is not offered (`voice` null).
 *
 * The microphone starts a turn, and while one is recorded it sends it (the same press again); while the words are
 * heard it waits. The bar says where the turn is and holds Cancel, Send, Talk, Stop reading, Read replies aloud and
 * Close. While a reply is written (`running`) the bar says so, and Talk still works: the words steer the reply.
 */
import { IconButton } from '@cuckcode/ui';
import { VoiceBar } from '@cuckcode/chat-ui';
import type { VoiceBarPhase } from '@cuckcode/ui';
import { useCopy } from '../../../copy/index.ts';
import type { ChatVoice } from './use-chat-voice.ts';
import type { ChatVoiceProblem } from './voice-turn.ts';

const PROBLEM_KEYS = {
  refused: 'code.voice.problem.refused',
  'no-account': 'code.voice.problem.noAccount',
  unheard: 'code.voice.problem.unheard',
  failed: 'code.voice.problem.failed',
} as const satisfies Readonly<Record<ChatVoiceProblem, string>>;

export function ChatVoiceMic({
  voice,
  disabled = false,
}: {
  readonly voice: ChatVoice | null;
  readonly disabled?: boolean;
}) {
  const t = useCopy();
  if (voice === null) return null;
  const { controller, snapshot } = voice;
  const listening = snapshot.phase === 'listening';
  const busy = snapshot.phase === 'starting' || snapshot.phase === 'transcribing';
  return (
    <IconButton
      icon="mic"
      variant={listening ? 'primary' : 'ghost'}
      pressed={listening}
      label={listening ? t('code.voice.composerSend') : t('code.voice.composerTalk')}
      disabled={busy || (disabled && !listening)}
      onClick={() => {
        if (listening) void controller.finish();
        else void controller.talk();
      }}
    />
  );
}

export function ChatVoiceBar({ voice, running }: { readonly voice: ChatVoice | null; readonly running: boolean }) {
  const t = useCopy();
  if (voice === null) return null;
  const { controller, snapshot } = voice;
  const current = snapshot.phase;
  if (current === 'off') return null;
  const phase: VoiceBarPhase = current === 'ready' && running ? 'waiting' : current;
  return (
    <VoiceBar
      phase={phase}
      label={t('code.voice.bar')}
      status={t(`code.voice.status.${phase}`)}
      problem={snapshot.problem === null ? null : t(PROBLEM_KEYS[snapshot.problem])}
      startedAt={snapshot.startedAt}
      level={controller.level}
      sendLabel={t('code.voice.send')}
      onSend={() => {
        void controller.finish();
      }}
      cancelLabel={t('code.voice.cancel')}
      onCancel={() => {
        controller.cancel();
      }}
      talkLabel={t('code.voice.talk')}
      onTalk={() => {
        void controller.talk();
      }}
      stopReadingLabel={t('code.voice.stopReading')}
      onStopReading={() => {
        controller.stopSpeaking();
      }}
      {...(snapshot.canSpeak
        ? {
            readAloud: {
              label: t('code.voice.readAloud'),
              on: snapshot.speakReplies,
              onChange: (on: boolean) => {
                controller.setSpeakReplies(on);
              },
            },
          }
        : {})}
      closeLabel={t('code.voice.close')}
      onClose={() => {
        controller.close();
      }}
    />
  );
}
