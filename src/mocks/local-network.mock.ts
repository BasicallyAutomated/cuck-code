/**
 * Mock answers of the LAN page's control route (`GET/PUT /v1/lan`, server/core/lan/controller.ts) for Settings › Open
 * on my network (src/app/code/local/NetworkSection.tsx). It is not a contract endpoint (the desktop app's own
 * route), so these are plain values a fake `Platform.localEngine` answers with, one per state the section renders:
 * off, on with a password, on with none (the warning), on with plain HTTP forced, a served instance on its start-up
 * password, turned off by a network change, and
 * no network at all. While on, the page is HTTPS with the app's pinned certificate (L.17).
 */
import type { LanInterface, LanStatus } from '../platform/types.ts';

/** A machine with Docker and WSL: the physical card is listed after the two bridges, and only it is picked. */
export const LAN_INTERFACES_MOCK: readonly LanInterface[] = [
  { name: 'docker0', address: '172.17.0.1', network: '172.17.0.0/16', private: true, virtual: true },
  { name: 'vEthernet (WSL)', address: '172.28.48.1', network: '172.28.48.0/20', private: true, virtual: true },
  { name: 'eth0', address: '10.10.1.20', network: '10.10.1.0/24', private: true, virtual: false },
];

/** A certificate's SHA-256 fingerprint as the engine reports it (made up). */
export const LAN_FINGERPRINT_MOCK =
  '3A:7F:C2:19:88:04:BE:5D:61:0A:F3:94:2E:C7:D8:15:4B:A9:60:7E:13:CC:F2:58:9D:06:E4:B1:7A:23:5F:C8';

const base: LanStatus = {
  enabled: false,
  running: false,
  passwordSet: false,
  passwordSource: null,
  served: false,
  url: null,
  previewUrl: null,
  tls: true,
  fingerprint: null,
  certificate: null,
  problem: null,
  interface: null,
  interfaces: LAN_INTERFACES_MOCK,
  warnings: [],
};

export const LAN_STATUS_MOCKS = {
  off: base,
  onWithPassword: {
    ...base,
    enabled: true,
    running: true,
    passwordSet: true,
    passwordSource: 'app',
    url: 'https://10.10.1.20:47800',
    previewUrl: 'https://10.10.1.20:47801',
    fingerprint: LAN_FINGERPRINT_MOCK,
    certificate: 'app',
    interface: 'eth0',
    warnings: [],
  },
  onWithoutPassword: {
    ...base,
    enabled: true,
    running: true,
    url: 'https://10.10.1.20:47800',
    previewUrl: 'https://10.10.1.20:47801',
    fingerprint: LAN_FINGERPRINT_MOCK,
    certificate: 'app',
    interface: 'eth0',
    warnings: ['no-password'],
  },
  /** The person forced plain HTTP: no certificate, and the warning that the password crosses in clear. */
  plainHttpForced: {
    ...base,
    enabled: true,
    running: true,
    passwordSet: true,
    passwordSource: 'app',
    tls: false,
    url: 'http://10.10.1.20:47800',
    previewUrl: 'http://10.10.1.20:47801',
    interface: 'eth0',
    warnings: ['plain-http'],
  },
  /** A served instance (`serve`) still on its start-up password: the source, and the one-line reset. */
  servedStartup: {
    ...base,
    enabled: true,
    running: true,
    passwordSet: true,
    passwordSource: 'startup',
    served: true,
    url: 'https://10.10.1.20:47800',
    previewUrl: 'https://10.10.1.20:47801',
    fingerprint: LAN_FINGERPRINT_MOCK,
    certificate: 'app',
    interface: 'eth0',
    warnings: [],
  },
  /** After first-run onboarding: the page signs in by the admin account, whose password it always has. */
  byAccount: {
    ...base,
    enabled: true,
    running: true,
    passwordSet: true,
    passwordSource: 'account',
    url: 'https://10.10.1.20:47800',
    previewUrl: 'https://10.10.1.20:47801',
    fingerprint: LAN_FINGERPRINT_MOCK,
    certificate: 'app',
    interface: 'eth0',
    warnings: [],
  },
  networkChanged: { ...base, interface: 'eth0', problem: 'network-changed' },
  noNetwork: { ...base, interfaces: [] },
} as const satisfies Record<string, LanStatus>;
