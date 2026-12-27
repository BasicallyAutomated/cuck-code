/**
 * Redacting secret-shaped values in a text: the core that legacy project import's scan (server/features/imports/
 * secrets.ts) and the Claude Code transfer's export (packages/cli/src/transfer) share. Every value that matches one of
 * the ONE set of secret shapes (packages/tool-host/src/policy/secrets.ts › SECRET_RULES) is replaced in place by its
 * marker, `[secret:NAME]`, the marker the secret store's redaction prints everywhere else.
 *
 * The name comes from what the value was assigned to (`TOKEN=…` → `TOKEN`), else from the rule (`GITHUB_TOKEN`), and
 * stays the same for the same value across every text one `SecretNames` sees. A finding carries the value so a caller
 * that stores it can (the import moves it into the project's secret store); a caller that only redacts drops it.
 */
import { SECRET_NAME_PATTERN } from '../../../src/api/worker/http/code.ts';
import { SECRET_RULES } from '../../../packages/tool-host/src/policy/secrets.ts';
import { secretMarker } from './redact.ts';

const ASSIGNED = /([A-Za-z_][A-Za-z0-9_]*)["']?\s*[:=]\s*["'`]?$/;

/** A store name from any text: upper snake case, inside the store's name rule. */
export function storeName(raw: string): string {
  let name = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
  if (name === '' || /^[0-9]/.test(name)) name = `SECRET_${name}`;
  if (name.startsWith('CC_')) name = `IMPORTED_${name}`;
  name = name.slice(0, 120);
  return SECRET_NAME_PATTERN.test(name) ? name : 'IMPORTED_SECRET';
}

/** Names stay unique per value: the same value keeps one name, another value under a taken name gets `_2`, `_3`… */
export class SecretNames {
  readonly #byValue = new Map<string, string>();
  readonly #taken = new Set<string>();

  name(wanted: string, value: string): string {
    const known = this.#byValue.get(value);
    if (known !== undefined) return known;
    let name = storeName(wanted);
    for (let n = 2; this.#taken.has(name); n++) name = `${storeName(wanted).slice(0, 115)}_${String(n)}`;
    this.#taken.add(name);
    this.#byValue.set(value, name);
    return name;
  }
}

export interface TextSecretFinding {
  readonly name: string;
  readonly value: string;
  /** 1-based line of the text. */
  readonly line: number;
  readonly rule: string;
}

/** The text with every secret-shaped value replaced by its marker, and what was found (in order). */
export function redactSecretsInText(
  text: string,
  names: SecretNames,
): { readonly text: string; readonly found: readonly TextSecretFinding[] } {
  const found: TextSecretFinding[] = [];
  const lines = text.split('\n').map((line, index) => {
    let current = line;
    for (const rule of SECRET_RULES) {
      const global = new RegExp(
        rule.pattern.source,
        rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`,
      );
      current = current.replace(global, (value: string, ...rest: unknown[]) => {
        const offset = rest.find((part): part is number => typeof part === 'number') ?? 0;
        const assigned = ASSIGNED.exec(current.slice(0, offset))?.[1];
        const name = names.name(assigned ?? rule.id, value);
        found.push({ name, value, line: index + 1, rule: rule.id });
        return secretMarker(name);
      });
    }
    return current;
  });
  return { text: found.length === 0 ? text : lines.join('\n'), found };
}
