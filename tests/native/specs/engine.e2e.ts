/**
 * Desktop local mode's ENGINE (src-tauri/src/engine.rs, docs/architecture/local-mode.md): the same server, as a Node
 * sidecar in MODE=local on SQLite, started by the app and stopped with it.
 *
 *  - the webview asks `local_engine` and gets a loopback port and a per-launch token; asking again answers the same;
 *  - the engine answers `/readyz`, and its API only with the token (none, a wrong one and a foreign Host are refused);
 *  - it is the local single-user engine: it answers the settings of the one local person from its SQLite file;
 *  - the engine is a child of the app: it has the app's pid as its parent (Linux, macOS and Windows:
 *    ../processes.ts asks each OS).
 *
 * The spec process is on the same machine as the app, so it talks to the engine with plain HTTP.
 */
import { request } from 'node:http';
import { $, browser, expect } from '@wdio/globals';
import { DEFAULT_FEATURE } from '../../../config/features.ts';
import { openRoute } from '../app.ts';
import { listeningPid, parentPid } from '../processes.ts';

interface Endpoint {
  readonly port: number;
  readonly token: string;
}

interface Answer {
  readonly status: number;
  readonly body: string;
}

/** One HTTP request with exactly these headers (fetch cannot set Host). */
function http(port: number, path: string, headers: Record<string, string>): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const call = request({ host: '127.0.0.1', port, path, method: 'GET', headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => {
        resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') });
      });
    });
    call.setTimeout(10_000, () => {
      call.destroy(new Error('the engine did not answer'));
    });
    call.on('error', reject);
    call.end();
  });
}

async function engineEndpoint(): Promise<Endpoint> {
  return await browser.execute(async () => {
    const { invoke } = (window as unknown as { __TAURI__: { core: { invoke: (command: string) => Promise<unknown> } } })
      .__TAURI__.core;
    return (await invoke('local_engine')) as { port: number; token: string };
  });
}

describe('desktop local-mode engine', () => {
  let endpoint: Endpoint;

  before(async () => {
    await openRoute(DEFAULT_FEATURE, undefined, { localMode: '' });
    await $('body').waitForExist();
    endpoint = await engineEndpoint();
  });

  it('hands the webview a loopback port and a 256-bit token, the same one each time', async () => {
    expect(endpoint.port).toBeGreaterThan(1023);
    expect(endpoint.token).toMatch(/^[0-9a-f]{64}$/);
    expect(await engineEndpoint()).toEqual(endpoint);
  });

  it('is ready, and refuses its API without the token, with a wrong one and under a foreign Host', async () => {
    const host = `127.0.0.1:${String(endpoint.port)}`;
    const bearer = `Bearer ${endpoint.token}`;
    const ready = await http(endpoint.port, '/readyz', { host });
    expect(ready.status).toBe(200);

    const refusals = await Promise.all([
      http(endpoint.port, '/v1/settings', { host }),
      http(endpoint.port, '/v1/settings', { host, authorization: `Bearer ${'0'.repeat(64)}` }),
      http(endpoint.port, '/v1/settings', { host: 'rebind.example.com', authorization: bearer }),
    ]);
    for (const refused of refusals) expect([401, 403]).toContain(refused.status);

    const allowed = await http(endpoint.port, '/v1/settings', { host, authorization: bearer });
    expect(allowed.status).toBe(200);
    expect(typeof JSON.parse(allowed.body)).toBe('object');
  });

  it('is a child of the app, and is the process that listens on its port', async () => {
    const appPid = await listeningPid(Number(process.env['TAURI_WEBDRIVER_PORT']));
    const enginePid = await listeningPid(endpoint.port);
    expect(appPid).not.toBeNull();
    expect(enginePid).not.toBeNull();
    expect(enginePid).not.toBe(appPid);
    expect(await parentPid(enginePid ?? 0)).toBe(appPid);
  });
});
