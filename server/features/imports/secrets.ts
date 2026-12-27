/**
 * The secret scan (A2d.4; DESIGN.md § Legacy project import, step 3): after the copy and before anything else reads
 * the project (the "Imported" commit, the inventory, any AI), every file is checked against the ONE set of secret
 * shapes (packages/tool-host/src/policy/secrets.ts, the same the git service's commit scan uses), and what is found is
 * moved into the project's secret store through its sink (`importFound`, server/features/project-secrets):
 *
 *  - a file that only ever holds secrets (an `.env`, a key or certificate store) has each value moved, then leaves the
 *    tree: its values reach commands as environment variables again, through the store;
 *  - any other file has each secret-shaped value replaced in place by its marker, `[secret:NAME]`, the marker the
 *    store's redaction prints everywhere else, so the file still reads as code and says which secret was there.
 *
 * A repository whose history came with it (a clone, or a zip with its git bundle) is the exception: a file whose text
 * is exactly what HEAD commits keeps that text (`kept`, see `keepCommitted`). Its values still move into the store, but
 * the commit already holds them, so rewriting the working copy would protect nothing and leave the canonical
 * repository dirty against its own history (a first `commit -a` would commit the markers). The analysis still sees
 * only markers (./analysis/source.ts redacts every read).
 *
 * The scan answers names and places only. A value leaves this module once, into `importFound`; it is never written
 * to the item, the report, the log or the analysis. Resuming is safe: the store keeps a name it already holds
 * (`exists`), and a redacted file holds no value to find again.
 */
import { lstat, open, readdir, readFile, rm } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import type { CodeImportSecretFinding } from '../../../src/api/contract/index.ts';
import { SECRET_FILES } from '../../../packages/tool-host/src/policy/secrets.ts';
import { redactSecretsInText, SecretNames } from '../../core/secrets/text-scan.ts';

/** Files larger than this are not scanned (nor read by the analysis: ./analysis/source.ts uses the same cap). */
export const SCAN_MAX_BYTES = 2 * 1024 * 1024;

export interface ScannedSecret {
  readonly name: string;
  readonly value: string;
  /** The file it was found in, relative to the project's folder. */
  readonly file: string;
  readonly foundAt: string;
  readonly rule: string;
  readonly action: 'removed' | 'redacted' | 'kept';
}

export interface ScanResult {
  readonly secrets: readonly ScannedSecret[];
  /** Files to rewrite (redacted text) or remove (null), relative to the project's folder. */
  readonly edits: ReadonlyMap<string, string | null>;
}

const ENV_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/;

const unquote = (value: string): string => {
  const first = value[0];
  if ((first === '"' || first === "'") && value.endsWith(first) && value.length >= 2) return value.slice(1, -1);
  return value.replace(/\s+#.*$/, '');
};

const isBinary = (bytes: Buffer): boolean => bytes.subarray(0, 8000).includes(0);

/** Folders the scan does not enter at the root: the repository's own data, and the harness's (`dataFolder`). */
async function* files(root: string, dataFolder: string, dir = ''): AsyncGenerator<string> {
  const SKIP_DIRS = new Set(['.git', dataFolder]);
  const entries = await readdir(path.join(root, dir), { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const relative = dir === '' ? entry.name : `${dir}/${entry.name}`;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name) || dir !== '') yield* files(root, dataFolder, relative);
    } else if (entry.isFile()) yield relative;
  }
}

/** The secrets of one text file, and its redacted text (null when nothing was found). */
function scanText(file: string, text: string, names: SecretNames, out: ScannedSecret[]): string | null {
  const redacted = redactSecretsInText(text, names);
  for (const hit of redacted.found)
    out.push({
      name: hit.name,
      value: hit.value,
      file,
      foundAt: `${file}:${String(hit.line)}`,
      rule: hit.rule,
      action: 'redacted',
    });
  return redacted.found.length > 0 ? redacted.text : null;
}

/** Scans the project's folder (read only): what to move into the store, and how each file changes. */
export async function scanProject(root: string, dataFolder: string, signal?: AbortSignal): Promise<ScanResult> {
  const secrets: ScannedSecret[] = [];
  const edits = new Map<string, string | null>();
  const names = new SecretNames();
  for await (const file of files(root, dataFolder)) {
    signal?.throwIfAborted();
    const absolute = path.join(root, file);
    const size = (await lstat(absolute)).size;
    const onlySecrets = SECRET_FILES.find((rule) => rule.pattern.test(file));
    if (onlySecrets !== undefined) {
      const text = size <= SCAN_MAX_BYTES ? await readFile(absolute, 'utf8') : '';
      if (onlySecrets.id === 'env-file') {
        text.split('\n').forEach((line, index) => {
          const match = ENV_LINE.exec(line);
          const value = match?.[2] === undefined ? '' : unquote(match[2]);
          if (match?.[1] === undefined || value === '') return;
          const name = names.name(match[1], value);
          secrets.push({
            name,
            value,
            file,
            foundAt: `${file}:${String(index + 1)}`,
            rule: onlySecrets.id,
            action: 'removed',
          });
        });
      } else if (text.trim() !== '') {
        const name = names.name(path.posix.basename(file), text.trim());
        secrets.push({ name, value: text.trim(), file, foundAt: file, rule: onlySecrets.id, action: 'removed' });
      }
      edits.set(file, null);
      continue;
    }
    if (size > SCAN_MAX_BYTES) continue;
    const bytes = await readFile(absolute);
    if (isBinary(bytes)) continue;
    const redacted = scanText(file, bytes.toString('utf8'), names, secrets);
    if (redacted !== null) edits.set(file, redacted);
  }
  return { secrets, edits };
}

/**
 * The scan with the files in `committed` left as they are (each a file whose text HEAD already commits): their edits
 * dropped and their findings marked `kept`. Their values are still in `secrets`, so they still reach the store.
 */
export function keepCommitted(scan: ScanResult, committed: ReadonlySet<string>): ScanResult {
  if (committed.size === 0) return scan;
  return {
    secrets: scan.secrets.map((secret) => (committed.has(secret.file) ? { ...secret, action: 'kept' } : secret)),
    edits: new Map([...scan.edits].filter(([file]) => !committed.has(file))),
  };
}

/** Applies the scan's edits: each file rewritten whole (never through a link) or removed. */
export async function applyEdits(root: string, edits: ReadonlyMap<string, string | null>): Promise<void> {
  for (const [file, text] of edits) {
    const absolute = path.join(root, file);
    if (text === null) {
      await rm(absolute, { force: true });
      continue;
    }
    // Opened without O_TRUNC and emptied through the handle: Windows refuses O_TRUNC without O_CREAT (EINVAL), and
    // O_CREAT would make a file the scan never saw. O_NOFOLLOW still refuses a link where Unix has one.
    const handle = await open(absolute, constants.O_WRONLY | constants.O_NOFOLLOW);
    try {
      await handle.truncate(0);
      await handle.writeFile(text, 'utf8');
    } finally {
      await handle.close();
    }
  }
}

/** The findings as the item and the report show them: names and places, never a value. */
export function findingsOf(
  secrets: readonly ScannedSecret[],
  outcome: {
    readonly imported: readonly string[];
    readonly skipped: readonly { readonly name: string; readonly reason: 'exists' | 'invalid' }[];
  },
): CodeImportSecretFinding[] {
  const skipped = new Map(outcome.skipped.map((entry) => [entry.name, entry.reason]));
  return secrets.map((secret) => ({
    name: secret.name,
    foundAt: secret.foundAt,
    rule: secret.rule,
    status: skipped.get(secret.name) ?? 'stored',
    action: secret.action,
  }));
}
