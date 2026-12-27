/**
 * Which network addresses the server may call on someone else's behalf (webhooks, web push, an app's fetch proxy).
 * Anything a person can type into a URL field is attacker-controlled, so the rule is an allow-list by exclusion: an
 * address is public only when it is none of the reserved, private, loopback, link-local (the cloud metadata
 * services, 169.254.169.254), carrier-grade NAT, documentation, multicast or otherwise special-purpose ranges.
 * IPv6 forms that embed an IPv4 address (v4-mapped, NAT64, 6to4) are judged by the address inside.
 */
import { isIP } from 'node:net';

/** `[network octets, prefix length]` of the IPv4 ranges that are not the public internet. */
const V4_RESERVED: readonly (readonly [readonly number[], number])[] = [
  [[0, 0, 0, 0], 8],
  [[10, 0, 0, 0], 8],
  [[100, 64, 0, 0], 10],
  [[127, 0, 0, 0], 8],
  [[169, 254, 0, 0], 16],
  [[172, 16, 0, 0], 12],
  [[192, 0, 0, 0], 24],
  [[192, 0, 2, 0], 24],
  [[192, 88, 99, 0], 24],
  [[192, 168, 0, 0], 16],
  [[198, 18, 0, 0], 15],
  [[198, 51, 100, 0], 24],
  [[203, 0, 113, 0], 24],
  [[224, 0, 0, 0], 4],
  [[240, 0, 0, 0], 4],
];

const v4Number = (octets: readonly number[]): number =>
  (((octets[0] ?? 0) << 24) | ((octets[1] ?? 0) << 16) | ((octets[2] ?? 0) << 8) | (octets[3] ?? 0)) >>> 0;

function parseV4(address: string): number[] | null {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
  return octets.every((octet) => octet >= 0 && octet <= 255) ? octets : null;
}

function v4Public(octets: readonly number[]): boolean {
  const value = v4Number(octets);
  return !V4_RESERVED.some(([base, bits]) => {
    const network = v4Number(base);
    const mask = (0xffffffff << (32 - bits)) >>> 0;
    return (value & mask) >>> 0 === (network & mask) >>> 0;
  });
}

/** The 16 bytes of an IPv6 address (`::`, an embedded dotted quad and a zone id handled), or null. */
function parseV6(address: string): number[] | null {
  let text = address.split('%')[0] ?? '';
  const dotted = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (dotted?.[1] !== undefined) {
    const v4 = parseV4(dotted[1]);
    if (v4 === null) return null;
    const hex = (high: number, low: number) => ((high << 8) | low).toString(16);
    text = `${text.slice(0, -dotted[1].length)}${hex(v4[0] ?? 0, v4[1] ?? 0)}:${hex(v4[2] ?? 0, v4[3] ?? 0)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const head = (halves[0] ?? '') === '' ? [] : (halves[0] ?? '').split(':');
  const tail = halves.length === 2 && (halves[1] ?? '') !== '' ? (halves[1] ?? '').split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
  const groups = [...head, ...Array.from({ length: halves.length === 2 ? missing : 0 }, () => '0'), ...tail];
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/i.test(group))) return null;
  return groups.flatMap((group) => {
    const value = Number.parseInt(group, 16);
    return [value >> 8, value & 0xff];
  });
}

function v6Public(bytes: readonly number[]): boolean {
  const at = (index: number) => bytes[index] ?? 0;
  const zeros = (from: number, to: number) => bytes.slice(from, to).every((byte) => byte === 0);
  // ::ffff:a.b.c.d (v4-mapped) and ::a.b.c.d (v4-compatible, deprecated): judged by the IPv4 address inside.
  if (zeros(0, 10) && ((at(10) === 0xff && at(11) === 0xff) || zeros(10, 12))) return v4Public(bytes.slice(12, 16));
  // 64:ff9b::/96 (NAT64): the IPv4 address inside; 64:ff9b:1::/48 is local-use.
  if (at(0) === 0x00 && at(1) === 0x64 && at(2) === 0xff && at(3) === 0x9b) {
    return zeros(4, 12) ? v4Public(bytes.slice(12, 16)) : false;
  }
  // 2002::/16 (6to4): the IPv4 address in bits 16–48.
  if (at(0) === 0x20 && at(1) === 0x02) return v4Public(bytes.slice(2, 6));
  // Only global unicast 2000::/3 is the public internet.
  if ((at(0) & 0xe0) !== 0x20) return false;
  // Special-purpose ranges inside it: 2001::/23 (IETF protocol assignments, Teredo, ORCHID), 2001:db8::/32 (docs),
  // 3fff::/20 (docs).
  if (at(0) === 0x20 && at(1) === 0x01 && (at(2) & 0xfe) === 0x00) return false;
  if (at(0) === 0x20 && at(1) === 0x01 && at(2) === 0x0d && at(3) === 0xb8) return false;
  if (at(0) === 0x3f && at(1) === 0xff && (at(2) & 0xf0) === 0x00) return false;
  return true;
}

/** Whether `address` (an IPv4 or IPv6 literal, brackets allowed) is on the public internet. Unparseable: not. */
export function isPublicAddress(address: string): boolean {
  const bare = address.startsWith('[') && address.endsWith(']') ? address.slice(1, -1) : address;
  const family = isIP(bare.split('%')[0] ?? '');
  if (family === 4) {
    const octets = parseV4(bare);
    return octets !== null && v4Public(octets);
  }
  if (family === 6) {
    const bytes = parseV6(bare);
    return bytes !== null && v6Public(bytes);
  }
  return false;
}
