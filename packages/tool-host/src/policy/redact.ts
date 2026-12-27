/**
 * Secret redaction for anything a host writes down (the audit log, diagnostics) and the SDK's logs: well-known
 * token shapes, `Bearer …`, `--token=…`-style flags and `NAME=value` assignments whose name looks like a secret
 * become `[redacted]`. Defence in depth: hosts log command lines and paths, never file contents or environments.
 */
import { isSecretName } from './env.ts';

export const REDACTED = '[redacted]';

const PATTERNS: readonly RegExp[] = [
  // Authorization headers and bearer tokens.
  /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  // GitHub, GitLab, Slack, npm, OpenAI/Anthropic-style keys, AWS access key ids, JWTs.
  /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16})\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  // URLs with credentials: scheme://user:password@host.
  /(?<=[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:)[^@\s/]+(?=@)/gi,
];

/** `--password=x`, `--api-key x`, `-p x` are too varied; flags whose name looks secret, with `=` or a space. */
const SECRET_FLAG =
  /(--?[A-Za-z0-9_-]*(?:token|secret|password|passwd|api-?key|access-?key|auth)[A-Za-z0-9_-]*)(=|\s+)(\S+)/gi;
/** `NAME=value` where NAME looks like a secret (shell assignments, env dumps). */
const ASSIGNMENT = /\b([A-Za-z_][A-Za-z0-9_]*)=("[^"]*"|'[^']*'|\S+)/g;

export function redact(text: string): string {
  let out = text;
  for (const pattern of PATTERNS) {
    out = out.replace(pattern, (_match, scheme: unknown) =>
      typeof scheme === 'string' && /^(Bearer|Basic|Token)$/i.test(scheme) ? `${scheme} ${REDACTED}` : REDACTED,
    );
  }
  out = out.replace(SECRET_FLAG, (_match, flag: string, sep: string) => `${flag}${sep}${REDACTED}`);
  out = out.replace(ASSIGNMENT, (match, name: string) => (isSecretName(name) ? `${name}=${REDACTED}` : match));
  return out;
}
