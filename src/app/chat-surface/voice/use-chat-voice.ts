/**
 * A chat's voice (capability `media.sessionVoice`): the controller for the chat on show (./voice-turn.ts), made from
 * the services, fed the host's current `send`, and told when a reply finishes so it can read it aloud. Null where the
 * switch is off or the platform cannot record (then no microphone is drawn and nothing is asked). Read in this one
 * place, so the switch folds voice out of the build.
 *
 * "A reply finished": a run of this chat ended (`running` went from true to false) and its last message is a reply
 * that completed (not stopped or failed); each reply is told once. Switching to another chat (`chatKey`) closes the
 * bar and stops whatever it was doing.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { Message } from '../../../api/contract/index.ts';
import { LOCALE } from '../../../copy/index.ts';
import { useServices } from '../../services.ts';
import { speakableReply } from './speakable.ts';
import { webSpeechOutput } from './speech.ts';
import { ChatVoiceController, type ChatVoiceSnapshot } from './voice-turn.ts';

export interface ChatVoice {
  readonly controller: ChatVoiceController;
  readonly snapshot: ChatVoiceSnapshot;
}

export interface ChatVoiceOptions {
  /** Which chat this is (its session id or draft key): another closes the bar. */
  readonly chatKey: string;
  /** Sends the words heard, as the composer's Send does (it steers a running reply). */
  readonly send: (text: string) => void;
  readonly running: boolean;
  readonly messages: readonly Message[];
  /** Test seam: the switch (default `media.sessionVoice`). */
  readonly enabled?: boolean;
}

const NO_VOICE = { subscribe: () => () => undefined, getSnapshot: () => null };

export function useChatVoice({
  chatKey,
  send,
  running,
  messages,
  enabled = CAPABILITIES.media.sessionVoice,
}: ChatVoiceOptions): ChatVoice | null {
  const { api, platform } = useServices();
  const recorder = platform.voiceRecorder;
  const [controller] = useState(() =>
    !enabled || recorder === undefined
      ? null
      : new ChatVoiceController({
          recorder,
          transcribe: (request) => api.transcribeSpeech(request),
          speech: webSpeechOutput(),
          language: LOCALE,
        }),
  );
  const store = controller ?? NO_VOICE;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  useEffect(() => {
    controller?.setSend(send);
  }, [controller, send]);

  // Another chat, or leaving: the bar closes and stops recording or reading.
  useEffect(
    () => () => {
      controller?.close();
    },
    [controller, chatKey],
  );

  // A run that ended with a completed reply: told once per reply.
  const wasRunning = useRef(running);
  const armed = useRef(false);
  const told = useRef<string | null>(null);
  useEffect(() => {
    if (controller === null) return;
    if (running) armed.current = false;
    else if (wasRunning.current) armed.current = true;
    wasRunning.current = running;
    if (!armed.current) return;
    const last = messages.at(-1);
    if (last?.role !== 'assistant' || last.status === 'streaming') return;
    armed.current = false;
    if (last.status !== 'complete' || told.current === last.id) return;
    told.current = last.id;
    controller.replyFinished(speakableReply(last));
  }, [controller, running, messages]);

  return controller === null || snapshot === null ? null : { controller, snapshot };
}
