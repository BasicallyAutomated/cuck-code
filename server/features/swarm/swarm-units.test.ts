/**
 * The LAN swarm's pure parts (L.23): the pairing code's certificate tag, the interface and its broadcast address,
 * the beacon's shape, the ceiling check and the clean environment a peer's commands get. The end-to-end proof is
 * ./verify-lan-swarm.test.ts.
 */
import type { NetworkInterfaceInfo } from 'node:os';
import { describe, expect, it } from 'vitest';
import { encodeBeacon, parseBeacon, type Beacon } from './beacon.ts';
import { codeMatches, displayCode, splitCode, tagOf } from './code.ts';
import { broadcastOf, inNetwork, swarmInterface } from './interface.ts';
import { peerEnv, placementAllowed } from './peers.ts';

const FP_A = Array.from({ length: 32 }, (_, i) => i.toString(16).toUpperCase().padStart(2, '0')).join(':');
const FP_B = Array.from({ length: 32 }, (_, i) => (255 - i).toString(16).toUpperCase().padStart(2, '0')).join(':');
const info = (address: string, netmask: string): NetworkInterfaceInfo => ({
  address,
  netmask,
  mac: 'a4:bb:6d:00:00:01',
  family: 'IPv4',
  internal: false,
  cidr: null,
});

describe('the pairing code', () => {
  it('carries a tag of the certificate that made it, and only that certificate matches', () => {
    const shown = displayCode('k7q2m9xd', FP_A);
    expect(shown).toMatch(/^K7Q2-M9XD-[0-9A-Z]{4}$/);
    const typed = splitCode(shown.toLowerCase().replace(/-/g, ' '));
    expect(typed).toEqual({ code: 'K7Q2M9XD', tag: shown.slice(10) });
    if (typed === null) throw new Error('unparsed');
    expect(codeMatches(typed, FP_A)).toBe(true);
    expect(codeMatches(typed, FP_A.toLowerCase().replace(/:/g, ''))).toBe(true);
    expect(codeMatches(typed, FP_B)).toBe(false);
    // Another code gets another tag under the same certificate.
    expect(tagOf('K7Q2M9XE', FP_A)).not.toBe(typed.tag);
    expect(tagOf('K7Q2M9XD', 'not a fingerprint')).toBeNull();
  });

  it('refuses what is not a code', () => {
    expect(splitCode('K7Q2-M9XD')).toBeNull();
    expect(splitCode('K7Q2-M9XD-12345')).toBeNull();
    expect(splitCode('K7Q2-M9X!-1234')).toBeNull();
  });
});

describe('the interface', () => {
  it('finds the broadcast address of the network the bind address is on, never another card’s', () => {
    expect(broadcastOf('10.10.12.0/24')).toBe('10.10.12.255');
    expect(broadcastOf('10.0.0.0/8')).toBe('10.255.255.255');
    expect(inNetwork('10.10.12.40', '10.10.12.0/24')).toBe(true);
    expect(inNetwork('::ffff:10.10.12.40', '10.10.12.0/24')).toBe(true);
    expect(inNetwork('172.17.0.2', '10.10.12.0/24')).toBe(false);
    const raw = {
      docker0: [info('172.17.0.1', '255.255.0.0')],
      eth0: [info('10.10.12.141', '255.255.255.0')],
    };
    expect(swarmInterface('10.10.12.141', raw)).toEqual({
      name: 'eth0',
      address: '10.10.12.141',
      network: '10.10.12.0/24',
      broadcast: '10.10.12.255',
    });
    expect(swarmInterface('127.0.0.12', raw)).toMatchObject({ network: '127.0.0.0/8', broadcast: '127.255.255.255' });
    expect(swarmInterface('10.9.9.9', raw)).toBeNull();
    expect(swarmInterface(null, raw)).toBeNull();
  });
});

describe('the beacon', () => {
  const beacon: Beacon = {
    instanceId: 'i_0123456789abcdef',
    name: 'Studio box',
    url: 'https://10.10.12.40:47802',
    fingerprint: FP_A,
    accepting: true,
  };

  it('round-trips, and anything else on the port is dropped', () => {
    expect(parseBeacon(encodeBeacon(beacon))).toEqual(beacon);
    expect(parseBeacon(encodeBeacon({ ...beacon, url: null, fingerprint: null, accepting: false }))).toMatchObject({
      url: null,
    });
    for (const bad of [
      { ...beacon, url: 'http://10.10.12.40:47802' },
      { ...beacon, url: 'https://x/path' },
      { ...beacon, instanceId: 'short' },
      { ...beacon, fingerprint: 'AB' },
      { ...beacon, name: '' },
    ])
      expect(parseBeacon(encodeBeacon(bad))).toBeNull();
    expect(parseBeacon(Buffer.from('not json'))).toBeNull();
    expect(parseBeacon(Buffer.from(JSON.stringify({ ...beacon, t: 'other', v: 1 })))).toBeNull();
    expect(parseBeacon(Buffer.alloc(2048, 32))).toBeNull();
  });
});

describe('a peer’s sessions here', () => {
  it('are capped by this machine’s ceiling for the peer', () => {
    expect(placementAllowed('none', 'sandbox')).toBe(false);
    expect(placementAllowed('sandbox', 'sandbox')).toBe(true);
    expect(placementAllowed('sandbox', 'direct')).toBe(false);
    expect(placementAllowed('sandbox', undefined)).toBe(false);
    expect(placementAllowed('direct', 'direct')).toBe(true);
    expect(placementAllowed('full', 'direct')).toBe(true);
  });

  it('get a clean environment: nothing of this app’s own', () => {
    const env = peerEnv({ PATH: '/bin', HOME: '/home/me', LOCAL_TOKEN: 'secret', DATABASE_URL: 'sqlite:x' });
    expect(env).toEqual({ PATH: '/bin', HOME: '/home/me' });
  });
});
