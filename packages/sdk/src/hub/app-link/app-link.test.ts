import { afterEach, describe, expect, it } from 'vitest';
import {
  agreedCapabilities,
  APP_LINK_HEADERS,
  APP_LINK_MAX_PIECE_BYTES,
  APP_LINK_REPLAY_WINDOW_MS,
  appLinkCompatibility,
  appLinkVerifierChecks,
  AppLinkNonceStore,
  AppLinkRowLedger,
  AppLinkSequencer,
  createAppLinkVerifier,
  findSecretValue,
  generateAppLinkKey,
  linkPairingPayload,
  parseLinkEvents,
  planTransfer,
  resetAppLinkVerifierChecks,
  signerFromKey,
  signLinkRequest,
  signWithLinkKey,
  verifyLinkSignature,
} from './index.ts';

afterEach(() => {
  resetAppLinkVerifierChecks();
});

async function setup(now = 1_800_000_000_000) {
  const key = await generateAppLinkKey();
  const signer = signerFromKey('install-1', key.privateKey);
  const verify = createAppLinkVerifier({
    publicKeyOf: (id) => Promise.resolve(id === 'install-1' ? key.publicKey : null),
    nonces: new AppLinkNonceStore(),
    now: () => now,
  });
  const request = async (body: string, at = now, path = '/app/batches') => {
    const headers = await signLinkRequest(signer, { method: 'POST', path, body }, at);
    return { method: 'POST', path, header: (name: string) => headers[name], body, headers };
  };
  return { key, signer, verify, request, now };
}

describe('app link signing (hub API 2.0)', () => {
  it('a signed request verifies; the same request again is a replay', async () => {
    const { verify, request } = await setup();
    const req = await request('{"seq":1}');
    expect(await verify(req)).toEqual({ ok: true, installId: 'install-1' });
    expect(await verify(req)).toEqual({ ok: false, code: 'replayed' });
  });

  it('refuses a changed body, path or method, an unknown install and a missing signature', async () => {
    const { verify, request } = await setup();
    const req = await request('{"seq":1}');
    expect(await verify({ ...req, body: '{"seq":2}' })).toMatchObject({ code: 'unauthorized' });
    expect(await verify({ ...req, path: '/app/handshake' })).toMatchObject({ code: 'unauthorized' });
    expect(await verify({ ...req, method: 'PUT' })).toMatchObject({ code: 'unauthorized' });
    const other: Record<string, string> = { ...req.headers, [APP_LINK_HEADERS.install]: 'install-2' };
    expect(await verify({ ...req, header: (name) => other[name] })).toMatchObject({ code: 'unauthorized' });
    const unsigned: Record<string, string> = { ...req.headers, [APP_LINK_HEADERS.signature]: '' };
    expect(await verify({ ...req, header: (name) => unsigned[name] })).toMatchObject({ code: 'unauthorized' });
  });

  it('refuses a timestamp outside the replay window, either way', async () => {
    const { verify, request, now } = await setup();
    expect(await verify(await request('{}', now - APP_LINK_REPLAY_WINDOW_MS - 1))).toMatchObject({ code: 'stale' });
    expect(await verify(await request('{}', now + APP_LINK_REPLAY_WINDOW_MS + 1))).toMatchObject({ code: 'stale' });
  });

  it('mutant: a signature check that accepts anything lets an unsigned request through (the test above catches it)', async () => {
    appLinkVerifierChecks.signatureValid = () => Promise.resolve(true);
    const { verify, request } = await setup();
    const req = await request('{}');
    const unsigned: Record<string, string> = { ...req.headers, [APP_LINK_HEADERS.signature]: '' };
    expect(await verify({ ...req, header: (name) => unsigned[name] })).toMatchObject({ ok: true });
  });

  it('the pairing proof binds the code to the key', async () => {
    const key = await generateAppLinkKey();
    const proof = await signWithLinkKey(key.privateKey, linkPairingPayload('ABCD-1234', key.publicKey, 'pc', 1));
    expect(
      await verifyLinkSignature(key.publicKey, linkPairingPayload('ABCD-1234', key.publicKey, 'pc', 1), proof),
    ).toBe(true);
    expect(
      await verifyLinkSignature(key.publicKey, linkPairingPayload('ABCD-9999', key.publicKey, 'pc', 1), proof),
    ).toBe(false);
  });
});

describe('sequenced batches and rows', () => {
  it('accepts increasing seqs, answers an exact repeat as duplicate, refuses anything else at or below', () => {
    const seq = new AppLinkSequencer();
    expect(seq.accept('i', 1, 'a')).toEqual({ status: 'accepted' });
    expect(seq.accept('i', 1, 'a')).toEqual({ status: 'duplicate' });
    expect(seq.accept('i', 1, 'b')).toEqual({ status: 'out-of-order', lastSeq: 1 });
    expect(seq.accept('i', 3, 'c')).toEqual({ status: 'accepted' });
    expect(seq.accept('i', 2, 'd')).toEqual({ status: 'out-of-order', lastSeq: 3 });
    expect(seq.accept('i', 0, 'e')).toEqual({ status: 'out-of-order', lastSeq: 3 });
    expect(seq.lastSeq('other')).toBe(0);
  });

  it('keeps each row id once and answers every id it holds', () => {
    const ledger = new AppLinkRowLedger<{ id: string; n: number }>();
    expect(ledger.keep([{ id: 'r1', n: 1 }])).toEqual(['r1']);
    expect(
      ledger.keep([
        { id: 'r1', n: 1 },
        { id: 'r2', n: 2 },
      ]),
    ).toEqual(['r1', 'r2']);
    expect(ledger.rows.map((row) => row.id)).toEqual(['r1', 'r2']);
  });
});

describe('versions, capabilities, transfers, frames, secrets', () => {
  it('refuses any 1.x and a malformed version; accepts another 2.x minor', () => {
    expect(appLinkCompatibility('1.1')).toEqual({ ok: false, reason: 'major', theirs: '1.1' });
    expect(appLinkCompatibility('1.0')).toMatchObject({ ok: false, reason: 'major' });
    expect(appLinkCompatibility('two')).toMatchObject({ ok: false, reason: 'malformed' });
    expect(appLinkCompatibility(undefined)).toMatchObject({ ok: false, reason: 'malformed' });
    expect(appLinkCompatibility('2.3')).toEqual({ ok: true });
    expect(agreedCapabilities(['projects', 'rows', 'transfers'], ['rows', 'projects', 'sessions'])).toEqual([
      'projects',
      'rows',
    ]);
  });

  it('cuts a transfer into pieces of at most 8 MiB', () => {
    const plan = planTransfer(20 * 1024 * 1024);
    expect(plan.pieceBytes).toBe(APP_LINK_MAX_PIECE_BYTES);
    expect(plan.pieces).toBe(3);
    expect(plan.range(2)).toEqual({ start: 16 * 1024 * 1024, end: 20 * 1024 * 1024 });
    expect(planTransfer(10, 64 * 1024 * 1024).pieceBytes).toBe(APP_LINK_MAX_PIECE_BYTES);
    expect(planTransfer(0).pieces).toBe(1);
  });

  it('parses server-sent frames across chunks, skipping comments and junk', () => {
    const first = parseLinkEvents('event: heartbeat\ndata: {"type":"heartbeat","at":"x"}\n\n: ping\n\nevent: req', '');
    expect(first.frames).toEqual([{ type: 'heartbeat', at: 'x' }]);
    const second = parseLinkEvents('uest\ndata: {"type":"unlinked","reason":"person"}\n\ndata: {oops\n\n', first.carry);
    expect(second.frames).toEqual([{ type: 'unlinked', reason: 'person' }]);
  });

  it('finds a secret value but lets references through', () => {
    expect(findSecretValue({ projects: [{ secretRefs: ['secret:DB'] }] })).toBeNull();
    expect(findSecretValue({ env: { token: 'secret:API' } })).toBeNull();
    expect(findSecretValue({ env: [{ name: 'API', value: 'hunter2' }] })).toBe('$.env[0].value');
  });
});
