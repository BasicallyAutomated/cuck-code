/**
 * What the LAN page remembers between launches (A1.20, L.17): whether it is on, the password's hash, the interface
 * the person picked, whether they forced plain HTTP, and the network it was turned on in (its fingerprint, network.ts). One small JSON file
 * beside the database, written atomically with owner-only permissions. Off by default; a missing or malformed file
 * is "off, no password" (never a crash, never "on").
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface LanState {
  readonly enabled: boolean;
  /** scrypt hash, or null when the person chose to skip the password (the page is then open to the network). */
  readonly passwordHash: string | null;
  /**
   * Where the stored password came from: set in the app (Settings › Network, `cuck serve password`), or the start-up
   * password a served instance seeded it with (`cuck serve --password-stdin`). Null with no password. A file written
   * before this was recorded reads as `app`, unless the start-up password then matches it (controller.ts).
   */
  readonly passwordSource: LanPasswordSource | null;
  /** The interface the person picked; null = the machine's one physical private interface, if it has exactly one. */
  readonly interfaceName: string | null;
  /** The network the page was turned on in (`fingerprintOf`); null until it first runs. Another one turns it off. */
  readonly network: string | null;
  /** The person forced plain HTTP (L.17): the password then crosses in clear. False (HTTPS) unless chosen. */
  readonly plainHttp: boolean;
}

export type LanPasswordSource = 'app' | 'startup';

export const LAN_OFF: LanState = {
  enabled: false,
  passwordHash: null,
  passwordSource: null,
  interfaceName: null,
  network: null,
  plainHttp: false,
};

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.length > 0 && value.length <= max ? value : null;

export interface LanStateStore {
  load(): LanState;
  save(state: LanState): void;
}

export function memoryStateStore(initial: LanState = LAN_OFF): LanStateStore {
  let current = initial;
  return {
    load: () => current,
    save: (state) => {
      current = state;
    },
  };
}

export function fileStateStore(file: string): LanStateStore {
  return {
    load() {
      try {
        const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
        if (typeof raw !== 'object' || raw === null) return LAN_OFF;
        const { enabled, passwordHash, passwordSource, interfaceName, network, plainHttp } = raw as Record<
          string,
          unknown
        >;
        const hash = typeof passwordHash === 'string' && passwordHash.startsWith('scrypt$') ? passwordHash : null;
        return {
          enabled: enabled === true,
          passwordHash: hash,
          // Only an explicit `startup` is the start-up password's; any other stored hash was set in the app.
          passwordSource: hash === null ? null : passwordSource === 'startup' ? 'startup' : 'app',
          interfaceName: text(interfaceName, 200),
          network: text(network, 300),
          // Only an explicit `true` is plain HTTP: a missing or odd value is HTTPS.
          plainHttp: plainHttp === true,
        };
      } catch {
        return LAN_OFF;
      }
    },
    save(state) {
      mkdirSync(dirname(file), { recursive: true });
      const temp = `${file}.${String(process.pid)}.tmp`;
      writeFileSync(temp, JSON.stringify(state), { mode: 0o600 });
      renameSync(temp, file);
    },
  };
}
