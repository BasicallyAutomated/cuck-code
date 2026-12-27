/**
 * Outside alert channels (DESIGN.md § When the owner is away): the runner and the watchdog send through these
 * directly, never through the app's server, whose web push and mail stop when it does. Which channel a
 * deployment uses is configuration; both adapters ship.
 */
import { anyObject, exactObject, int, oneOf, RequestError, str } from '../../../runner/src/strict.ts';

export type AlertChannelConfig =
  | {
      readonly kind: 'http';
      readonly url: string;
      /** A header whose value is read from a file (a push service's token), never written in the config. */
      readonly authHeader?: { readonly name: string; readonly valueFile: string };
    }
  | {
      readonly kind: 'smtp';
      readonly host: string;
      readonly port: number;
      /** `tls`: TLS from the first byte (465); `starttls`: upgrade before AUTH (587); `none`: a LAN relay only. */
      readonly security: 'tls' | 'starttls' | 'none';
      readonly user?: string;
      readonly passwordFile?: string;
      readonly from: string;
      readonly to: readonly string[];
      /** Accept a self-signed certificate (a private relay); off by default. */
      readonly allowSelfSigned: boolean;
    };

const EMAIL = /^[^\s@<>]+@[^\s@<>]+$/;
const PATH = /^\/[^\0]*$/;

export function parseAlerts(value: unknown, where: string): AlertChannelConfig[] {
  if (!Array.isArray(value) || value.length > 8)
    throw new RequestError('invalid', `${where}: expected up to 8 channels`);
  return value.map((raw, i): AlertChannelConfig => {
    const at = `${where}[${String(i)}]`;
    const kind = oneOf(anyObject(raw, at)['kind'], `${at}.kind`, ['http', 'smtp'] as const);
    if (kind === 'http') {
      const r = exactObject(raw, at, ['kind', 'url'], ['authHeader']);
      const auth =
        r['authHeader'] === undefined
          ? undefined
          : exactObject(r['authHeader'], `${at}.authHeader`, ['name', 'valueFile']);
      return {
        kind,
        url: str(r['url'], `${at}.url`, /^https?:\/\/\S+$/, 1024),
        ...(auth === undefined
          ? {}
          : {
              authHeader: {
                name: str(auth['name'], `${at}.authHeader.name`, /^[A-Za-z][A-Za-z0-9-]{0,63}$/),
                valueFile: str(auth['valueFile'], `${at}.authHeader.valueFile`, PATH, 1024),
              },
            }),
      };
    }
    const r = exactObject(
      raw,
      at,
      ['kind', 'host', 'port', 'security', 'from', 'to'],
      ['user', 'passwordFile', 'allowSelfSigned'],
    );
    const to = r['to'];
    if (!Array.isArray(to) || to.length === 0 || to.length > 16)
      throw new RequestError('invalid', `${at}.to: 1 to 16 addresses`);
    if ((r['user'] === undefined) !== (r['passwordFile'] === undefined)) {
      throw new RequestError('invalid', `${at}: user and passwordFile go together`);
    }
    return {
      kind,
      host: str(r['host'], `${at}.host`, /^[A-Za-z0-9.:-]+$/, 255),
      port: int(r['port'], `${at}.port`, 1, 65_535),
      security: oneOf(r['security'], `${at}.security`, ['tls', 'starttls', 'none'] as const),
      from: str(r['from'], `${at}.from`, EMAIL, 254),
      to: to.map((t, j) => str(t, `${at}.to[${String(j)}]`, EMAIL, 254)),
      allowSelfSigned: r['allowSelfSigned'] === true,
      ...(r['user'] === undefined
        ? {}
        : {
            user: str(r['user'], `${at}.user`, /^\S+$/, 254),
            passwordFile: str(r['passwordFile'], `${at}.passwordFile`, PATH, 1024),
          }),
    };
  });
}
