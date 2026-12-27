/**
 * Speech to text for a chat's voice turn (POST /v1/voice/transcriptions, src/api/contract/voice.ts): one finished
 * recording goes to the person's speech-to-text account and its words come back. Fireworks serves Whisper on its
 * audio host, OpenAI-compatible (`multipart/form-data`: `file`, `model`, `language`; the answer `{ text }`).
 *
 * The key is the person's Fireworks AI account (the vault, else the environment's account: ../accounts/vendor-key.ts),
 * opened for this one request and sent in its header only (never logged, never answered). With none, the answer is
 * `no-account` and the app says which account to add. A vendor's refusal is an error the app shows; nothing retries
 * by itself. Every call made is booked on the ledger (`bookTranscription`, feature `voice.transcribe`), priced by the
 * recording's length.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { HttpError, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import type { Actor } from '../accounts/service.ts';
import { vendorKeyFor } from '../accounts/vendor-key.ts';
import { insertLedgerRow } from '../ledger/repo.ts';

/** Fireworks' audio host (Whisper v3), beside its inference API. */
export const FIREWORKS_AUDIO_BASE = 'https://audio-prod.api.fireworks.ai/v1';
export const TRANSCRIBE_MODEL = 'whisper-v3';
/**
 * Fireworks' serverless Whisper-v3-large (`whisper-v3` on its audio host), per audio minute: "[Serverless]
 * Whisper-v3-large (beam size 5) | $0.0015" in the "$ per audio min" column of Fireworks' own announcement,
 * https://fireworks.ai/blog/fast-whisper-transcription-api (2024-12-09, read 2026-12-15; its pricing pages list no audio
 * rows). Billed per audio minute; the page states no rounding, so a recording is priced pro rata by its length.
 */
export const FIREWORKS_WHISPER_USD_PER_MINUTE = 0.0015;

/** The ledger's feature key for a voice turn's speech-to-text. */
export const TRANSCRIBE_FEATURE = 'voice.transcribe';

/** What a recording of `durationMs` costs to hear. */
export function transcriptionCostUsd(durationMs: number): number {
  return (Math.max(0, durationMs) / 60_000) * FIREWORKS_WHISPER_USD_PER_MINUTE;
}

/** A recording of a few minutes is heard in seconds; past this the vendor is not answering. */
const TRANSCRIBE_TIMEOUT_MS = 90_000;

/** Each container's file name (the vendor reads the format from it). */
const EXTENSIONS: Readonly<Record<string, string>> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/flac': 'flac',
};

export interface SpeechInput {
  readonly audio: Uint8Array;
  readonly mimeType: string;
  /** BCP 47 (`en-GB`): Whisper takes its language subtag (`en`). */
  readonly language?: string;
}

export interface SpeechKey {
  readonly apiKey: string;
  readonly baseUrl: string;
  /** The account the ledger names (null id: the environment's account, named by its label). */
  readonly accountId?: string | null;
  readonly accountLabel?: string | null;
}

/** The person's speech-to-text key, or null when they hold none. */
export async function speechKeyFor(
  services: AppServices,
  db: Kysely<CoreTables>,
  actor: Actor,
): Promise<SpeechKey | null> {
  const account = await vendorKeyFor(services, db, actor, 'fireworks');
  if (account !== null)
    return {
      apiKey: account.apiKey.reveal(),
      baseUrl: FIREWORKS_AUDIO_BASE,
      accountId: account.accountId,
      accountLabel: account.accountLabel,
    };
  const env = services.config.FIREWORKS_API_KEY;
  return env === undefined || env.trim() === ''
    ? null
    : { apiKey: env, baseUrl: FIREWORKS_AUDIO_BASE, accountId: null, accountLabel: 'FIREWORKS_API_KEY' };
}

/** What the vendor's failure is, as the contract's error (its message for developers, never the key). */
function vendorError(status: number): HttpError {
  if (status === 401 || status === 403)
    return new HttpError('unavailable', 'The speech-to-text account refused its key.', { retryable: false });
  if (status === 429) return new HttpError('rate_limited', 'The speech-to-text account is rate limited.');
  if (status === 400 || status === 413 || status === 415)
    return validation(`The speech-to-text service could not read the recording (${String(status)}).`);
  return new HttpError('unavailable', `The speech-to-text service answered ${String(status)}.`);
}

/** The file extension of a recording's container, or null when it cannot be transcribed (no vendor is called). */
export function speechExtension(mimeType: string): string | null {
  return EXTENSIONS[mimeType.split(';', 1)[0]?.trim().toLowerCase() ?? ''] ?? null;
}

/** The recording's words (trimmed; empty when nothing was said). */
export async function transcribe(key: SpeechKey, input: SpeechInput, fetchImpl: typeof fetch = fetch): Promise<string> {
  const type = input.mimeType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  const extension = speechExtension(type);
  if (extension === null) throw validation(`A recording in ${type} cannot be transcribed.`);
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(input.audio)], { type }), `speech.${extension}`);
  form.append('model', TRANSCRIBE_MODEL);
  form.append('response_format', 'json');
  const language = input.language?.split('-', 1)[0]?.toLowerCase();
  if (language !== undefined && /^[a-z]{2,3}$/.test(language)) form.append('language', language);
  let response: Response;
  try {
    response = await fetchImpl(`${key.baseUrl.replace(/\/+$/, '')}/audio/transcriptions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS),
    });
  } catch {
    throw new HttpError('unavailable', 'The speech-to-text service could not be reached.');
  }
  if (!response.ok) throw vendorError(response.status);
  const answer: unknown = await response.json().catch(() => null);
  const text =
    typeof answer === 'object' && answer !== null && 'text' in answer && typeof answer.text === 'string'
      ? answer.text
      : null;
  if (text === null) throw new HttpError('unavailable', 'The speech-to-text service answered without words.');
  return text.trim();
}

/**
 * One call's ledger row (feature `voice.transcribe`, model `fireworks/whisper-v3`): heard, it costs its length at
 * FIREWORKS_WHISPER_USD_PER_MINUTE; a recording sent without its length (an older app) and a failed call book no cost
 * and say why. Audio has no tokens: both counts are 0. Written on the bare database, so a failed call's row outlives
 * the request's own rolled-back work. A ledger write that fails is logged, never the person's error.
 */
export async function bookTranscription(
  services: AppServices,
  actor: Actor,
  call: {
    readonly key: SpeechKey;
    readonly durationMs: number | null;
    readonly outcome: 'ok' | 'failed';
    readonly latencyMs: number;
    readonly errorCode?: string;
  },
): Promise<void> {
  const ok = call.outcome === 'ok';
  const costUsd = ok && call.durationMs !== null ? transcriptionCostUsd(call.durationMs) : null;
  const costGap = ok
    ? call.durationMs === null
      ? 'the app did not send the recording’s length, so its per-minute price is not known'
      : null
    : 'the call failed: what was billed, if anything, is not known';
  try {
    await insertLedgerRow(services.db, {
      id: randomUUID(),
      orgId: actor.orgId,
      userId: actor.userId,
      projectId: null,
      role: 'fast',
      feature: TRANSCRIBE_FEATURE,
      outcome: call.outcome,
      accountId: call.key.accountId ?? null,
      accountLabel: call.key.accountLabel ?? null,
      modelId: `fireworks/${TRANSCRIBE_MODEL}`,
      tier: 'fast',
      reason: null,
      hops: [],
      inputTokens: 0,
      outputTokens: 0,
      costUsd,
      costGap,
      latencyMs: call.latencyMs,
      errorCode: ok ? null : (call.errorCode ?? 'failed'),
      at: services.now(),
    });
  } catch (error) {
    services.log.warn({ err: error }, 'a voice transcription could not be booked on the ledger');
  }
}
