/** The relay's frames (L.20, ./hub-relay.ts): text and binary worker-wire frames survive the road; order and size are checked. */
import { describe, expect, it } from 'vitest';
import { encodeBinaryFrame } from '../../../packages/tool-host/src/wire/worker-mux.ts';
import type { AppLinkToolHostFrame } from '../../../packages/sdk/src/hub/app-link/index.ts';
import { RelaySocket, relayFrameFrom, relayFrameOf } from './hub-relay.ts';

describe('the AutoHUB relay socket', () => {
  it('carries a text frame and a binary frame, each as itself', async () => {
    const sent: AppLinkToolHostFrame[] = [];
    const out = new RelaySocket('lease-1', (frame) => {
      sent.push(frame);
      return Promise.resolve();
    });
    const binary = encodeBinaryFrame({ s: 's1', id: 'c1', offset: 0, final: true }, new Uint8Array([1, 2, 3]));
    await out.sendText('{"type":"resume"}');
    await out.sendBinary(binary);
    expect(sent.map((frame) => frame.seq)).toEqual([1, 2]);
    // The hub carries the flag to the agent, which needs it to tell the two apart (ah103's toolHost.binary).
    expect(sent.map((frame) => frame.binary === true)).toEqual([false, true]);
    expect(relayFrameFrom(relayFrameOf('{"a":1}'))).toEqual({ text: '{"a":1}' });

    const into = new RelaySocket('lease-1', () => Promise.resolve());
    const texts: string[] = [];
    const bytes: Uint8Array[] = [];
    into.onText((text) => texts.push(text));
    into.onBinary((chunk) => bytes.push(chunk));
    for (const frame of sent) into.receive(frame);
    expect(texts).toEqual(['{"type":"resume"}']);
    expect(bytes.map((chunk) => [...chunk])).toEqual([[...binary]]);
  });

  it('believes the hub’s binary flag over the first byte', () => {
    const into = new RelaySocket('lease-4', () => Promise.resolve());
    const bytes: Uint8Array[] = [];
    into.onBinary((chunk) => bytes.push(chunk));
    // A binary chunk that happens to start with `{` is still binary when the hub says so.
    into.receive({ type: 'toolHost', leaseId: 'lease-4', seq: 1, frame: relayFrameOf('{xyz'), binary: true });
    expect(bytes).toHaveLength(1);
    expect(relayFrameFrom(relayFrameOf('{xyz'), false)).toEqual({ text: '{xyz' });
  });

  it('closes on a frame out of order or seen twice', () => {
    const into = new RelaySocket('lease-2', () => Promise.resolve());
    let closed = false;
    into.onClose(() => {
      closed = true;
    });
    into.receive({ type: 'toolHost', leaseId: 'lease-2', seq: 1, frame: relayFrameOf('{}') });
    expect(closed).toBe(false);
    into.receive({ type: 'toolHost', leaseId: 'lease-2', seq: 1, frame: relayFrameOf('{}') });
    expect(closed).toBe(true);
    expect(into.problem).toMatch(/^out-of-order/);
  });

  it('refuses to send a frame over 64 KiB', async () => {
    const out = new RelaySocket('lease-3', () => Promise.resolve());
    await expect(out.sendBinary(new Uint8Array(64 * 1024 + 1))).rejects.toThrow(/64 KiB/);
  });
});
