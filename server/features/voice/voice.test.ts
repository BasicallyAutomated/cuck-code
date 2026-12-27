/**
 * A chat's voice turn on the engine (POST /v1/voice/transcriptions): with no speech-to-text account the answer says
 * so; with the person's Fireworks key the recording goes to Fireworks' Whisper as a multipart upload and its words
 * come back; a vendor's refusal is an error, never words.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { ledgerDb } from '../ledger/repo.ts';
import { FIREWORKS_AUDIO_BASE, TRANSCRIBE_MODEL, transcribe, transcriptionCostUsd } from './transcribe.ts';

/** The address a `fetch` input names. */
const urlOf = (input: string | URL | Request): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

const AUDIO = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3]);
const body = { audio: Buffer.from(AUDIO).toString('base64'), mimeType: 'audio/webm', language: 'en-GB' };

describe('transcribe (Fireworks Whisper)', () => {
  it('posts the recording, the model and the language, and answers the trimmed words', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = vi.fn((url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: urlOf(url), init: init ?? {} });
      return Promise.resolve(Response.json({ text: '  Run the tests.  ' }));
    });
    const text = await transcribe(
      { apiKey: 'fw-key', baseUrl: FIREWORKS_AUDIO_BASE },
      { audio: AUDIO, mimeType: 'audio/webm;codecs=opus', language: 'pt-BR' },
      fake,
    );
    expect(text).toBe('Run the tests.');
    const call = calls[0];
    expect(call?.url).toBe(`${FIREWORKS_AUDIO_BASE}/audio/transcriptions`);
    expect(new Headers(call?.init.headers).get('authorization')).toBe('Bearer fw-key');
    const form = call?.init.body as FormData;
    expect(form.get('model')).toBe(TRANSCRIBE_MODEL);
    expect(form.get('language')).toBe('pt');
    const file = form.get('file') as File;
    expect(file.name).toBe('speech.webm');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(AUDIO);
  });

  it('a refused key is an error that does not retry, never words', async () => {
    const fake = vi.fn(() => Promise.resolve(new Response('no', { status: 401 })));
    await expect(
      transcribe({ apiKey: 'bad', baseUrl: FIREWORKS_AUDIO_BASE }, { audio: AUDIO, mimeType: 'audio/webm' }, fake),
    ).rejects.toMatchObject({ code: 'unavailable', retryable: false });
  });

  it('refuses a container it cannot name before calling anyone', async () => {
    const fake = vi.fn(() => Promise.resolve(Response.json({ text: 'x' })));
    await expect(
      transcribe({ apiKey: 'k', baseUrl: FIREWORKS_AUDIO_BASE }, { audio: AUDIO, mimeType: 'audio/x-unknown' }, fake),
    ).rejects.toMatchObject({ code: 'validation' });
    expect(fake).not.toHaveBeenCalled();
  });
});

describe('POST /v1/voice/transcriptions', () => {
  let t: TestServer | null = null;
  afterEach(async () => {
    vi.restoreAllMocks();
    await t?.close();
    t = null;
  });

  it('answers no-account when the person holds no speech-to-text key, and calls no vendor', async () => {
    t = await testServer();
    const spy = vi.spyOn(globalThis, 'fetch');
    const res = await t.request('POST', '/v1/voice/transcriptions', { body });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ kind: 'no-account' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('hears the recording with the Fireworks key and answers its words', async () => {
    t = await testServer({ FIREWORKS_API_KEY: 'fw-env-key' });
    const real = globalThis.fetch;
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation((url, init) =>
        urlOf(url).startsWith(FIREWORKS_AUDIO_BASE)
          ? Promise.resolve(Response.json({ text: 'Fix the first failing test.' }))
          : real(url, init),
      );
    const res = await t.request('POST', '/v1/voice/transcriptions', { body });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ kind: 'text', text: 'Fix the first failing test.' });
    const call = spy.mock.calls.find(([url]) => urlOf(url).startsWith(FIREWORKS_AUDIO_BASE));
    expect(new Headers(call?.[1]?.headers).get('authorization')).toBe('Bearer fw-env-key');
  });

  it('a recording that is not base64 audio is refused before any vendor is called', async () => {
    t = await testServer({ FIREWORKS_API_KEY: 'fw-env-key' });
    const spy = vi.spyOn(globalThis, 'fetch');
    const res = await t.request('POST', '/v1/voice/transcriptions', {
      body: { audio: 'not base64!', mimeType: 'text/html' },
    });
    expect(res.statusCode).toBe(400);
    expect(spy.mock.calls.some(([url]) => urlOf(url).startsWith(FIREWORKS_AUDIO_BASE))).toBe(false);
  });

  it('a heard recording is booked on the ledger at Fireworks’ per-minute price, by the recording’s length', async () => {
    t = await testServer({ FIREWORKS_API_KEY: 'fw-env-key' });
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) =>
      urlOf(url).startsWith(FIREWORKS_AUDIO_BASE) ? Promise.resolve(Response.json({ text: 'Hi.' })) : real(url, init),
    );
    const res = await t.request('POST', '/v1/voice/transcriptions', { body: { ...body, durationMs: 90_000 } });
    expect(res.statusCode).toBe(200);
    const rows = await ledgerDb(t.handle.db)
      .selectFrom('ai_ledger')
      .select(['feature', 'model_id', 'outcome', 'cost_usd', 'cost_gap', 'input_tokens', 'output_tokens'])
      .where('feature', '=', 'voice.transcribe')
      .execute();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      model_id: `fireworks/${TRANSCRIBE_MODEL}`,
      outcome: 'ok',
      cost_gap: null,
      input_tokens: 0,
      output_tokens: 0,
    });
    // A minute and a half at $0.0015 a minute.
    expect(Number(rows[0]?.cost_usd)).toBeCloseTo(0.00225, 12);
  });

  it('a recording sent without its length is booked with no cost and says why; a refused one books a failed row', async () => {
    t = await testServer({ FIREWORKS_API_KEY: 'fw-env-key' });
    const real = globalThis.fetch;
    let status = 200;
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) =>
      urlOf(url).startsWith(FIREWORKS_AUDIO_BASE)
        ? Promise.resolve(status === 200 ? Response.json({ text: 'Hi.' }) : new Response('busy', { status }))
        : real(url, init),
    );
    expect((await t.request('POST', '/v1/voice/transcriptions', { body })).statusCode).toBe(200);
    status = 503;
    expect(
      (await t.request('POST', '/v1/voice/transcriptions', { body: { ...body, durationMs: 4_000 } })).statusCode,
    ).toBe(503);
    const rows = await ledgerDb(t.handle.db)
      .selectFrom('ai_ledger')
      .select(['outcome', 'cost_usd', 'cost_gap'])
      .where('feature', '=', 'voice.transcribe')
      .orderBy('created_at')
      .execute();
    expect(rows.map((row) => [row.outcome, row.cost_usd, row.cost_gap === null])).toEqual([
      ['ok', null, false],
      ['failed', null, false],
    ]);
  });
});

describe('transcriptionCostUsd', () => {
  it('is $0.0015 an audio minute, pro rata by the millisecond, and never negative', () => {
    expect(transcriptionCostUsd(60_000)).toBeCloseTo(0.0015, 15);
    expect(transcriptionCostUsd(1_000)).toBeCloseTo(0.0015 / 60, 15);
    expect(transcriptionCostUsd(0)).toBe(0);
    expect(transcriptionCostUsd(-5)).toBe(0);
  });
});
