/** The game-server wire's own rules (./game-server.ts): frame checks, chunking, and the hub's relay. */
import { describe, expect, it } from 'vitest';
import {
  APP_LINK_GAME_SERVER_FRAME_BYTES,
  AppLinkGameServerHubRelay,
  AppLinkGameServerRefused,
  checkGameServerFrame,
  gameServerBytes,
  gameServerChunks,
  type AppLinkGameServerDownFrame,
} from './game-server.ts';

const base = { runId: 'run-1', connectionId: 'c-1' } as const;

describe('game-server wire (P.10)', () => {
  it('checks data frames: base64, at most 64 KiB, the next seq', () => {
    const data = gameServerChunks(new Uint8Array(10))[0] ?? '';
    expect(checkGameServerFrame({ type: 'gameServer.data', ...base, seq: 1, data }, 0)).toEqual({ ok: true });
    expect(checkGameServerFrame({ type: 'gameServer.data', ...base, seq: 3, data }, 1)).toMatchObject({
      code: 'out-of-order',
    });
    const big = btoa('x'.repeat(APP_LINK_GAME_SERVER_FRAME_BYTES + 3));
    expect(checkGameServerFrame({ type: 'gameServer.data', ...base, seq: 1, data: big }, 0)).toMatchObject({
      code: 'too-large',
    });
    expect(checkGameServerFrame({ type: 'gameServer.data', ...base, seq: 1, data: '%%%%' }, 0)).toMatchObject({
      code: 'malformed',
    });
    expect(checkGameServerFrame({ type: 'gameServer.close', ...base, reason: 'nope' })).toMatchObject({
      code: 'malformed',
    });
    expect(checkGameServerFrame({ type: 'gameServer.connect', runId: 'a b', connectionId: 'c' })).toMatchObject({
      code: 'malformed',
    });
  });

  it('chunks bytes into 64 KiB frames and back', () => {
    const bytes = new Uint8Array(APP_LINK_GAME_SERVER_FRAME_BYTES * 2 + 5).map((_, n) => n % 251);
    const chunks = gameServerChunks(bytes);
    expect(chunks).toHaveLength(3);
    const back = chunks.flatMap((chunk) => [...gameServerBytes(chunk)]);
    expect(back).toEqual([...bytes]);
  });

  it('the hub relay: open, numbered data both ways, a refusal, and app-offline', async () => {
    const sent: AppLinkGameServerDownFrame[] = [];
    let online = true;
    const relay = new AppLinkGameServerHubRelay({
      send: (frame) => {
        if (!online) return false;
        sent.push(frame);
        return true;
      },
      newId: () => `c-${String(sent.length + 1)}`,
    });
    const heard: number[][] = [];
    const ended: string[] = [];
    const pending = relay.connect('run-1', {
      onData: (bytes) => heard.push([...bytes]),
      onClose: (reason) => ended.push(reason),
    });
    expect(sent[0]).toEqual({ type: 'gameServer.connect', runId: 'run-1', connectionId: 'c-1' });
    relay.onItem({ type: 'gameServer.connection', runId: 'run-1', connectionId: 'c-1', status: 'open' });
    const connection = await pending;
    connection.write(new Uint8Array([1, 2, 3]));
    expect(sent[1]).toMatchObject({ type: 'gameServer.data', seq: 1 });
    relay.onItem({ type: 'gameServer.data', ...base, seq: 1, data: gameServerChunks(new Uint8Array([9]))[0] ?? '' });
    expect(heard).toEqual([[9]]);
    // A frame out of order ends the connection (`protocol`, told to the app).
    relay.onItem({ type: 'gameServer.data', ...base, seq: 5, data: '' });
    expect(ended).toEqual(['protocol']);
    expect(sent.at(-1)).toMatchObject({ type: 'gameServer.close', reason: 'protocol' });

    const full = relay.connect('run-1', { onData: () => undefined, onClose: () => undefined });
    const id = (sent.at(-1) as { connectionId: string }).connectionId;
    relay.onItem({
      type: 'gameServer.connection',
      runId: 'run-1',
      connectionId: id,
      status: 'refused',
      httpStatus: 503,
      reason: 'The game is full (1 players).',
    });
    await expect(full).rejects.toMatchObject({ httpStatus: 503 });

    online = false;
    await expect(relay.connect('run-1', { onData: () => undefined, onClose: () => undefined })).rejects.toBeInstanceOf(
      AppLinkGameServerRefused,
    );
  });
});
