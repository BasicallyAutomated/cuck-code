/**
 * The voice module: a chat's voice turn (capability `media.sessionVoice`, src/app/chat-surface/voice). The app records
 * one turn, `transcribeSpeech` hears it through the person's speech-to-text account (./transcribe.ts), and the app sends
 * the words as an ordinary message; the reply is read aloud on the device, so nothing else is served here. The Chat
 * tab's streamed voice mode (`startVoiceSession`, `media.voiceMode`) is not built on the engine. No tables.
 */
import {
  transcribeSpeechRequestSchema,
  transcriptionSchema,
  TRANSCRIBE_AUDIO_MAX_CHARS,
} from '../../../src/api/worker/http/voice.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { actorOf } from '../accounts/context.ts';
import { HttpError } from '../../core/errors.ts';
import { bookTranscription, speechExtension, speechKeyFor, transcribe } from './transcribe.ts';

/** The JSON around the recording. */
const BODY_SLACK = 4_096;

export const voiceModule = defineModule({
  id: 'voice',
  routes(routes, services) {
    routes.add(
      'transcribeSpeech',
      {
        body: transcribeSpeechRequestSchema,
        response: transcriptionSchema,
        bodyLimit: TRANSCRIBE_AUDIO_MAX_CHARS + BODY_SLACK,
        rateLimit: { bucket: 'voice.transcribe', limit: 60, windowSeconds: 60 },
      },
      async ({ body, ctx }) => {
        const actor = actorOf(signedIn(ctx));
        const key = await speechKeyFor(services, ctx.db, actor);
        if (key === null) return { kind: 'no-account' } as const;
        const started = Date.now();
        const booking = { key, durationMs: body.durationMs ?? null };
        let text: string;
        try {
          text = await transcribe(key, {
            audio: Buffer.from(body.audio, 'base64'),
            mimeType: body.mimeType,
            ...(body.language === undefined ? {} : { language: body.language }),
          });
        } catch (error) {
          // A container nobody can hear is refused before any vendor is called: nothing to book.
          if (speechExtension(body.mimeType) !== null)
            await bookTranscription(services, actor, {
              ...booking,
              outcome: 'failed',
              latencyMs: Date.now() - started,
              errorCode: error instanceof HttpError ? error.code : 'failed',
            });
          throw error;
        }
        await bookTranscription(services, actor, {
          ...booking,
          outcome: 'ok',
          latencyMs: Date.now() - started,
        });
        return { kind: 'text', text } as const;
      },
    );
  },
});
