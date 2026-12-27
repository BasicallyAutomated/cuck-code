/**
 * Reading a reply aloud on the device (a chat's voice turn, ./voice-turn.ts): the engine's speech synthesis (the Web
 * Speech API's `speechSynthesis`), so no audio is fetched and nothing is billed. The text goes in sentence-sized
 * utterances, one after the other (./speakable.ts › speechChunks); `cancel` stops at once and drops the rest.
 * Absent (`webSpeechOutput` answers null) where the engine has none (jsdom, WebKitGTK builds without it): the reply is
 * then not offered aloud.
 */
import { speechChunks } from './speakable.ts';

export interface SpeechOutput {
  /** Reads `text` in `lang` (BCP 47); `onEnd` once all of it was said, or it was cancelled. */
  speak(text: string, lang: string, onEnd: () => void): void;
  /** Stops now; the rest is dropped (its `onEnd` runs). */
  cancel: () => void;
}

interface SynthesisGlobals {
  readonly speechSynthesis?: SpeechSynthesis;
  readonly SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance;
}

/** The engine's speech synthesis, or null where it has none. */
export function webSpeechOutput(scope: SynthesisGlobals = globalThis): SpeechOutput | null {
  const synthesis = scope.speechSynthesis;
  const Utterance = scope.SpeechSynthesisUtterance;
  if (synthesis === undefined || Utterance === undefined) return null;
  /** Counts reads: a cancelled read's late `end` events do nothing. */
  let run = 0;
  let pendingEnd: (() => void) | null = null;
  const finish = () => {
    const end = pendingEnd;
    pendingEnd = null;
    end?.();
  };
  return {
    speak(text, lang, onEnd) {
      run += 1;
      const mine = run;
      synthesis.cancel();
      finish();
      const chunks = speechChunks(text);
      if (chunks.length === 0) {
        onEnd();
        return;
      }
      pendingEnd = onEnd;
      chunks.forEach((chunk, index) => {
        const utterance = new Utterance(chunk);
        utterance.lang = lang;
        if (index === chunks.length - 1) {
          const done = () => {
            if (mine === run) finish();
          };
          utterance.onend = done;
          utterance.onerror = done;
        }
        synthesis.speak(utterance);
      });
    },
    cancel() {
      run += 1;
      synthesis.cancel();
      finish();
    },
  };
}
