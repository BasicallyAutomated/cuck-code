import { describe, expect, it } from 'vitest';
import {
  acceptHello,
  acceptWelcome,
  answerChallenge,
  LinkError,
  newChallenge,
  parseChallenge,
  type SecureChannel,
} from './protocol.ts';

const SECRET = 'a'.repeat(48);

function handshake(runnerSecret = SECRET, hubSecret = SECRET): { hub: SecureChannel; runner: SecureChannel } {
  const challenge = parseChallenge(JSON.stringify(newChallenge()));
  const hello = answerChallenge(runnerSecret, 'atlas-1', challenge);
  const accepted = acceptHello(JSON.stringify(hello), challenge, (id) => (id === 'atlas-1' ? hubSecret : undefined));
  const runner = acceptWelcome(JSON.stringify(accepted.welcome), runnerSecret, challenge, hello);
  return { hub: accepted.channel, runner };
}

describe('the runner link handshake', () => {
  it('authenticates both ends and carries sealed frames both ways', () => {
    const { hub, runner } = handshake();
    expect(runner.open(hub.seal({ id: 1, request: { op: 'info' } }))).toEqual({ id: 1, request: { op: 'info' } });
    expect(hub.open(runner.seal({ id: 1, ok: true }))).toEqual({ id: 1, ok: true });
  });

  it('refuses a runner with the wrong secret, and an unknown runner, the same way', () => {
    expect(() => handshake('b'.repeat(48), SECRET)).toThrow('runner not authenticated');
    const challenge = newChallenge();
    const hello = answerChallenge(SECRET, 'atlas-1', challenge);
    expect(() => acceptHello(JSON.stringify(hello), challenge, () => undefined)).toThrow('runner not authenticated');
  });

  it('refuses a hub that cannot prove the secret (a relaying look-alike)', () => {
    const challenge = newChallenge();
    const hello = answerChallenge(SECRET, 'atlas-1', challenge);
    const forged = { t: 'welcome', v: 1, mac: '0'.repeat(64) };
    expect(() => acceptWelcome(JSON.stringify(forged), SECRET, challenge, hello)).toThrow('hub not authenticated');
  });

  it('refuses a hello answered for another challenge (replayed)', () => {
    const first = newChallenge();
    const hello = answerChallenge(SECRET, 'atlas-1', first);
    expect(() => acceptHello(JSON.stringify(hello), newChallenge(), () => SECRET)).toThrow(LinkError);
  });

  it('refuses extra fields in handshake frames', () => {
    const challenge = newChallenge();
    const hello = { ...answerChallenge(SECRET, 'atlas-1', challenge), privileged: true };
    expect(() => acceptHello(JSON.stringify(hello), challenge, () => SECRET)).toThrow('fields must be exactly');
  });
});

describe('a sealed channel', () => {
  it('refuses a changed body', () => {
    const { hub, runner } = handshake();
    const frame = JSON.parse(hub.seal({ id: 1, request: { op: 'info' } })) as Record<string, unknown>;
    frame['body'] = JSON.stringify({ id: 1, request: { op: 'remove', args: { sandboxId: 'f'.repeat(64) } } });
    expect(() => runner.open(JSON.stringify(frame))).toThrow('MAC does not match');
  });

  it('refuses a replayed frame and a skipped one', () => {
    const { hub, runner } = handshake();
    const first = hub.seal({ id: 1 });
    runner.open(first);
    expect(() => runner.open(first)).toThrow('out of sequence');
    hub.seal({ id: 2 });
    expect(() => runner.open(hub.seal({ id: 3 }))).toThrow('out of sequence');
  });

  it('refuses a frame reflected back to its sender', () => {
    const { hub } = handshake();
    expect(() => hub.open(hub.seal({ id: 1 }))).toThrow('MAC does not match');
  });

  it('refuses frames of another session', () => {
    const one = handshake();
    const two = handshake();
    expect(() => two.runner.open(one.hub.seal({ id: 1 }))).toThrow('MAC does not match');
  });
});
