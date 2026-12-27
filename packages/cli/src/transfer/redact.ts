/**
 * The export's secret scan: every text the bundle packs goes through the ONE scan the import uses
 * (server/core/secrets/text-scan.ts over packages/tool-host's SECRET_RULES), each value replaced by `[secret:NAME]`.
 * What was removed is recorded by place only (path and line, or a JSON file's field), never the value: the value is
 * dropped here and is in no file, summary or upload.
 */
import type { ClaudeTransferRedaction, ClaudeTransferSecretScan } from '../../../../src/api/contract/index.ts';
import { redactSecretsInText, SecretNames } from '../../../../server/core/secrets/text-scan.ts';

export class BundleRedactor {
  readonly #names = new SecretNames();
  readonly #redactions: ClaudeTransferRedaction[] = [];

  /** A file's text, redacted; each finding recorded at its 1-based line of `bundlePath`. */
  lines(bundlePath: string, text: string): string {
    const result = redactSecretsInText(text, this.#names);
    for (const hit of result.found)
      this.#redactions.push({ path: bundlePath, line: hit.line, field: null, rule: hit.rule, name: hit.name });
    return result.text;
  }

  /** One field of a JSON file (`turns[2].text`), redacted; each finding recorded under that field. */
  field(bundlePath: string, field: string, text: string): string {
    const result = redactSecretsInText(text, this.#names);
    for (const hit of result.found)
      this.#redactions.push({ path: bundlePath, line: null, field, rule: hit.rule, name: hit.name });
    return result.text;
  }

  /** A field whose redaction lands in another file's field (a LEDGER.md line read into ledger.json). */
  record(redaction: ClaudeTransferRedaction): void {
    this.#redactions.push(redaction);
  }

  /** Redacts without recording (the caller records where the text ends up). */
  quiet(text: string): {
    readonly text: string;
    readonly found: readonly { line: number; rule: string; name: string }[];
  } {
    return redactSecretsInText(text, this.#names);
  }

  redactions(): readonly ClaudeTransferRedaction[] {
    return [...this.#redactions];
  }

  summary(filesScanned: number): ClaudeTransferSecretScan {
    const byRule: Record<string, number> = {};
    for (const redaction of this.#redactions) byRule[redaction.rule] = (byRule[redaction.rule] ?? 0) + 1;
    return { filesScanned, redactions: this.#redactions.length, byRule };
  }
}
