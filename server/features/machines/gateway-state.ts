/**
 * What the worker gateway remembers between launches (L.18): the "Accept workers" switch and the gateway's ONE
 * certificate, its private key sealed under the app secret's `worker-gateway` key. One small JSON file beside the
 * database (`worker-gateway.json`, owner-only, written atomically); an in-memory database keeps it in memory.
 *
 *  - Accept workers is ON by default: pairing still needs a one-time code made on this machine (or the LAN page), so
 *    an unpaired worker gets nothing, and the person can turn it off (every worker is then refused at connect).
 *  - A missing or malformed file is (never a crash). A certificate whose key no longer opens
 *    (the app secret was replaced) is made anew: its fingerprint changes, so paired workers refuse it until paired
 *    again, which is what a pin is for.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { credentialKey, open, seal } from '../../core/secrets/index.ts';
import { fingerprintOfPem, makeGatewayCertificate, type GatewayCertificate } from './certificate.ts';

const AAD = 'worker-gateway/tls-key/v1';

interface Stored {
  readonly acceptWorkers: boolean;
  readonly certificate: string | null;
  /** The sealed PKCS#8 PEM. */
  readonly sealedKey: string | null;
}

const DEFAULT: Stored = { acceptWorkers: true, certificate: null, sealedKey: null };

export interface GatewayStateStore {
  acceptWorkers(): boolean;
  setAcceptWorkers(on: boolean): void;
  /** The certificate, made and saved the first time (or when the stored key no longer opens). */
  certificate(commonName: string, now: Date): GatewayCertificate;
}

interface Backing {
  load(): Stored;
  save(stored: Stored): void;
}

function fileBacking(file: string): Backing {
  return {
    load() {
      try {
        const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
        if (typeof raw !== 'object' || raw === null) return DEFAULT;
        const { acceptWorkers, certificate, sealedKey } = raw as Record<string, unknown>;
        return {
          acceptWorkers: acceptWorkers !== false,
          certificate: typeof certificate === 'string' ? certificate : null,
          sealedKey: typeof sealedKey === 'string' ? sealedKey : null,
        };
      } catch {
        return DEFAULT;
      }
    },
    save(stored) {
      mkdirSync(dirname(file), { recursive: true });
      const temp = `${file}.${String(process.pid)}.tmp`;
      writeFileSync(temp, JSON.stringify(stored), { mode: 0o600 });
      renameSync(temp, file);
    },
  };
}

function memoryBacking(): Backing {
  let current = DEFAULT;
  return {
    load: () => current,
    save: (stored) => {
      current = stored;
    },
  };
}

/** The store over `file` (undefined: in memory), sealing the key with `secret` (`secretFor(config, 'worker-gateway')`). */
export function gatewayStateStore(file: string | undefined, secret: string): GatewayStateStore {
  const backing = file === undefined ? memoryBacking() : fileBacking(file);
  const key = credentialKey(secret);
  let state = backing.load();
  let opened: GatewayCertificate | null = null;
  const save = (next: Stored): void => {
    backing.save(next);
    state = next;
  };
  return {
    acceptWorkers: () => state.acceptWorkers,
    setAcceptWorkers(on) {
      save({ ...state, acceptWorkers: on });
    },
    certificate(commonName, now) {
      if (opened !== null) return opened;
      if (state.certificate !== null && state.sealedKey !== null) {
        try {
          const privateKey = open(key, AAD, state.sealedKey);
          opened = { certificate: state.certificate, privateKey, fingerprint: fingerprintOfPem(state.certificate) };
          return opened;
        } catch {
          // The app secret changed (or the file was edited): a new certificate, and a new fingerprint to pin.
        }
      }
      const made = makeGatewayCertificate(commonName, now);
      save({ ...state, certificate: made.certificate, sealedKey: seal(key, AAD, made.privateKey) });
      opened = made;
      return made;
    },
  };
}
