/**
 * MEASUREMENT (not a gate): `MEASURE_LIVE=1 pnpm exec vitest run --project server <this file>` prints what a client
 * receives, and when, for the owner's case (2026-11-25): 20 s of slow reasoning, a command decided, the command running
 * 15 s, then the answer. Skipped unless asked: the gate is ./verify-live-activity.test.ts.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import type { CodeSession } from '../../../src/api/contract/index.ts';
import { testServer } from '../../test/harness.ts';
import { LOCAL_MODULES } from '../index.ts';
import { setSessionHosting } from './hosting.ts';
import { describeArrival, slowModel, timedStream } from './live-activity.support.ts';

const MEASURE = process.env['MEASURE_LIVE'] === '1';
/** Where the timeline goes (vitest hides console output in this repo's config). */
const OUT = process.env['MEASURE_OUT'] ?? path.join(tmpdir(), 'cc-measure-live.txt');
const log = (line: string): void => {
  appendFileSync(OUT, `${line}\n`);
};

describe.skipIf(!MEASURE)('measure: what a slow turn looks like on the wire', () => {
  it('prints the timeline', { timeout: 120_000 }, async () => {
    const TOKEN = randomBytes(24).toString('hex');
    const root = await mkdtemp(path.join(tmpdir(), 'cc-measure-'));
    const t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    const host = createMemoryToolHost({ files: { 'notes.md': 'hi\n' } });
    const script = {
      thinkMs: Number(process.env['THINK_MS'] ?? 20_000),
      deltaEveryMs: Number(process.env['DELTA_MS'] ?? 400),
      commandSeconds: Number(process.env['CMD_S'] ?? 15),
      argsMs: Number(process.env['ARGS_MS'] ?? 0),
      reviewMs: Number(process.env['REVIEW_MS'] ?? 3_000),
    };
    setSessionHosting(t.built.services, {
      model: () => slowModel(script),
      toolHost: () => Promise.resolve({ host, dispose: () => Promise.resolve() }),
    });
    await t.built.app.listen({ port: 0, host: '127.0.0.1' });
    const base = `http://127.0.0.1:${String((t.built.app.server.address() as AddressInfo).port)}`;
    try {
      const call = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
        const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
        expect(response.statusCode, response.body).toBe(200);
        return response.json<T>();
      };
      const project = await call<{ id: string }>('POST', '/v1/code/projects', { name: 'M', source: { kind: 'empty' } });
      const session = await call<CodeSession>('POST', `/v1/code/projects/${project.id}/sessions`, {
        toolHost: 'server',
        permissionMode: 'auto',
      });
      const arrivals = await timedStream(
        `${base}/v1/code/sessions/${session.id}/messages`,
        TOKEN,
        {
          clientMessageId: randomUUID(),
          assistantClientMessageId: randomUUID(),
          content: 'Sleep a while.',
          liveActivity: true,
        },
        (arrival) => {
          log(describeArrival(arrival));
          const part =
            arrival.event.type === 'message.part'
              ? (arrival.event.part as { type: string; id?: string; status?: string })
              : null;
          if (part?.type === 'permission_request' && part.status === 'pending')
            void t.request('POST', `/v1/code/sessions/${session.id}/permissions/${part.id ?? ''}`, {
              token: TOKEN,
              body: { decision: 'allow_once' },
            });
        },
      );
      log(`script ${JSON.stringify(script)}`);
      // The longest stretch with no event at all while the turn ran.
      let gap = 0;
      for (let at = 1; at < arrivals.length; at += 1)
        gap = Math.max(gap, (arrivals[at]?.at ?? 0) - (arrivals[at - 1]?.at ?? 0));
      log(`longest silence: ${String(gap)} ms over ${String(arrivals.length)} events`);
    } finally {
      setSessionHosting(t.built.services, null);
      await t.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});
