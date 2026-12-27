/**
 * The secret shapes, ONE definition (A2.20): `pnpm check:secrets` (scripts/check-secrets.ts) scans the tree with them,
 * and the server's git service (server/features/git) scans every commit's staged changes with them before it commits.
 * Fixed, high-confidence shapes only: a private key (PEM, OpenSSH, PGP, the Tauri updater's minisign key, plain or
 * base64 as `tauri signer generate` writes it), cloud and API tokens, and files that only ever hold secrets.
 */
import { toBase64 } from '../lib/text.ts';

export interface SecretRule {
  readonly id: string;
  readonly description: string;
  readonly pattern: RegExp;
}

/**
 * Base64 of a text at the start of a file (what `tauri signer generate` writes): only whole 3-byte groups, whose
 * 4 characters do not depend on what follows the text.
 */
export function base64Prefix(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return toBase64(bytes.subarray(0, bytes.length - (bytes.length % 3)));
}

// Built from parts so this file never matches its own rules.
const DASHES = '-'.repeat(5);
const MINISIGN_SECRET = ['untrusted comment: ', ' encrypted secret key'] as const;

export const SECRET_RULES: readonly SecretRule[] = [
  {
    id: 'private-key',
    description: 'a PEM / OpenSSH / PGP private key',
    pattern: new RegExp(`${DASHES}BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?${DASHES}`),
  },
  {
    id: 'minisign-secret-key',
    description: 'a minisign / Tauri updater secret key',
    pattern: new RegExp(
      [
        `${MINISIGN_SECRET[0]}(?:minisign|rsign)${MINISIGN_SECRET[1]}`,
        base64Prefix(`${MINISIGN_SECRET[0]}rsign${MINISIGN_SECRET[1]}`),
        base64Prefix(`${MINISIGN_SECRET[0]}minisign${MINISIGN_SECRET[1]}`),
      ].join('|'),
    ),
  },
  { id: 'aws-access-key', description: 'an AWS access key id', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  {
    id: 'github-token',
    description: 'a GitHub token',
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/,
  },
  { id: 'gitlab-token', description: 'a GitLab token', pattern: /\bglpat-[A-Za-z0-9_-]{20,}\b/ },
  { id: 'slack-token', description: 'a Slack token', pattern: /\bxox[abposr]-[A-Za-z0-9-]{10,}/ },
  {
    id: 'slack-webhook',
    description: 'a Slack webhook URL',
    pattern: /hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]+/,
  },
  { id: 'stripe-secret', description: 'a Stripe secret key', pattern: /\b[rs]k_live_[A-Za-z0-9]{20,}\b/ },
  { id: 'google-api-key', description: 'a Google API key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { id: 'npm-token', description: 'an npm token', pattern: /\bnpm_[A-Za-z0-9]{36}\b/ },
  {
    id: 'anthropic-key',
    description: 'an Anthropic API key',
    pattern: /\bsk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{40,}/,
  },
  {
    id: 'openai-key',
    description: 'an OpenAI API key',
    pattern: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}T3BlbkFJ[A-Za-z0-9_-]{20,}/,
  },
  { id: 'sendgrid-key', description: 'a SendGrid API key', pattern: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/ },
];

/** Files that only ever hold secrets, by path. */
export const SECRET_FILES: readonly SecretRule[] = [
  { id: 'env-file', description: 'an .env file', pattern: /(?:^|\/)\.env(?:\.(?!example$|sample$|template$)[^/]+)?$/ },
  {
    id: 'key-file',
    description: 'a key or certificate store',
    pattern: /\.(?:pem|key|p12|pfx|p8|jks|keystore|ppk)$|(?:^|\/)id_(?:rsa|dsa|ecdsa|ed25519)$/,
  },
];

export interface SecretFinding {
  readonly file: string;
  /** 1-based; 0 for a finding on the path itself. */
  readonly line: number;
  readonly rule: string;
  readonly description: string;
}

/** The findings in one file's text (no allowlist applied). */
export function scanText(file: string, text: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  const lines = text.split('\n');
  lines.forEach((line, index) => {
    for (const rule of SECRET_RULES) {
      if (rule.pattern.test(line))
        findings.push({ file, line: index + 1, rule: rule.id, description: rule.description });
    }
  });
  return findings;
}

export function scanPath(file: string): SecretFinding[] {
  return SECRET_FILES.filter((rule) => rule.pattern.test(file)).map((rule) => ({
    file,
    line: 0,
    rule: rule.id,
    description: rule.description,
  }));
}
