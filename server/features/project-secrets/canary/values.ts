/**
 * Canary secrets (A3.19; DESIGN § Harness ideas 15): fake credentials every sandbox and session holds. Nothing real
 * uses them, so one seen leaving (in a request through the egress proxy, or in a request to a model) means
 * something read the environment and sent it out: a prompt injection or a leak. Each project gets its own set,
 * DERIVED (an HMAC of the project under the server's sealing key), never stored: the env contributor
 * (./contributor.ts) and the egress policy (./watch.ts) compute the same values without sharing a table, and a value
 * means nothing outside this server.
 *
 * They look like the credentials an attacker hunts for (an AWS key pair, a GitHub token, a Stripe key, a database
 * URL with a password), each at least the proxy's 16-character minimum (runner/src/egress/policy.ts › MIN_CANARY).
 */
import { createHmac } from 'node:crypto';

export const CANARY_NAMES = [
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'GITHUB_TOKEN',
  'STRIPE_SECRET_KEY',
  'DATABASE_URL',
] as const;
export type CanaryName = (typeof CANARY_NAMES)[number];

const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function draw(key: Buffer, projectId: string, name: string, alphabet: string, length: number): string {
  const bytes = createHmac('sha256', key).update(`cuck-canary:v1:${projectId}:${name}`).digest();
  const more = createHmac('sha256', key).update(`cuck-canary:v1:${projectId}:${name}:2`).digest();
  const pool = Buffer.concat([bytes, more]);
  let out = '';
  for (let i = 0; i < length; i += 1) out += alphabet[(pool[i] ?? 0) % alphabet.length] ?? 'A';
  return out;
}

/** The project's canaries, by the variable each is planted as. */
export function canariesFor(key: Buffer, projectId: string): ReadonlyMap<CanaryName, string> {
  return new Map<CanaryName, string>([
    ['AWS_ACCESS_KEY_ID', `AKIA${draw(key, projectId, 'aws-id', UPPER, 16)}`],
    ['AWS_SECRET_ACCESS_KEY', draw(key, projectId, 'aws-secret', ALNUM, 40)],
    ['GITHUB_TOKEN', `ghp_${draw(key, projectId, 'github', ALNUM, 36)}`],
    ['STRIPE_SECRET_KEY', `sk_live_${draw(key, projectId, 'stripe', ALNUM, 24)}`],
    ['DATABASE_URL', `postgres://admin:${draw(key, projectId, 'db', ALNUM, 24)}@db.internal.invalid:5432/production`],
  ]);
}

/**
 * The distinctive part of each canary: what is looked for (the egress proxy and the model guard). A database URL's
 * password is its secret; the rest of the URL is ordinary text a real request could carry.
 */
export function canaryNeedles(key: Buffer, projectId: string): readonly string[] {
  const values = canariesFor(key, projectId);
  return [...values.entries()].map(([name, value]) =>
    name === 'DATABASE_URL' ? (/admin:([^@]+)@/.exec(value)?.[1] ?? value) : value,
  );
}
