/**
 * The engine's request lines name the request (overnight 2026-11-19: all 6,972 read `"req":{"remoteAddress":""}`
 * and `"res":{}`, because the censoring step copied the raw request before its serialiser saw it), and stay
 * censored: a key-shaped string in the URL never reaches the line.
 */
import Fastify from 'fastify';
import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { LOG_CENSORING } from './app.ts';

const KEY = `sk-ant-${'a1B2c3D4'.repeat(5)}`;

describe('request log lines', () => {
  it('carry the method, the url and the status, with a key in the url censored', async () => {
    const lines: string[] = [];
    const app = Fastify({
      logger: {
        level: 'info',
        stream: new Writable({
          write(chunk: Buffer, _encoding, next) {
            lines.push(chunk.toString('utf8'));
            next();
          },
        }),
        ...LOG_CENSORING,
      },
    });
    app.get('/v1/things', () => ({ ok: true }));
    const response = await app.inject({ method: 'GET', url: `/v1/things?key=${KEY}` });
    expect(response.statusCode).toBe(200);
    app.log.info({ apiKey: KEY, note: `with ${KEY}` }, 'other line');
    await app.close();
    const parsed = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    const incoming = parsed.find((line) => line['msg'] === 'incoming request');
    const completed = parsed.find((line) => line['msg'] === 'request completed');
    expect(incoming?.['req']).toMatchObject({ method: 'GET', url: expect.stringContaining('/v1/things') as string });
    expect(completed?.['res']).toEqual({ statusCode: 200 });
    expect(lines.join('')).not.toContain(KEY);
  });
});
