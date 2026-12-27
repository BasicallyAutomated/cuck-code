/**
 * The approval args hash (src/api/contract/approval-requests.ts › `argsHash`): sha256, lower-case hex, of the
 * arguments' canonical JSON (`canonicalArgs`: keys sorted at every depth). Web Crypto, so it runs the same in the
 * page, the api.worker (the mock backend) and Node (the reference server).
 */
import { canonicalArgs } from '../api/contract/approval-requests.ts';

export async function argsHash(args: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalArgs(args));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
