/**
 * Is a model server the person's OWN (on this machine or their own network)? A base URL whose host is a loopback or
 * private-network address (IPv4 10/8, 172.16/12, 192.168/16, 169.254/16, 100.64/10; IPv6 ::1, fc00::/7, fe80::/10;
 * `localhost`). Such a server may be reached over plain http (an OpenAI-compatible account on a LAN llama.cpp
 * gateway, docs/backend/README.md § Models), is sent `max_tokens` rather than OpenAI's `max_completion_tokens`, and may
 * be STARTING its model when a call arrives (./providers/openai.ts `coldStart`). Only literal addresses count: a host
 * NAME could resolve anywhere, so it gets no exemption.
 */
export function isSelfHostedBase(baseUrl: string): boolean {
  let host: string;
  try {
    host = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host.startsWith('[') && host.endsWith(']')) return privateV6(host.slice(1, -1));
  const parts = host.split('.');
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return false;
  const [a, b] = parts.map(Number) as [number, number, number, number];
  if (parts.some((part) => Number(part) > 255)) return false;
  return (
    a === 127 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

function privateV6(address: string): boolean {
  if (address === '::1') return true;
  const first = Number.parseInt(address.split(':')[0] ?? '', 16);
  if (Number.isNaN(first)) return false;
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
}
