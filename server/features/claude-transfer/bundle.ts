/**
 * Reading a Claude Code transfer bundle (src/api/contract/claude-transfer.ts, format v1) before anything is written.
 * The zip is unpacked by the import's safe unzip (../imports/zip.ts: escapes, links, bombs and caps refused), then
 * every claim the bundle makes is checked:
 *
 *  - `manifest.json` exists, is JSON, names this format (`not_a_bundle`) and version 1 (`unsupported_version`), and
 *    matches the manifest schema field for field (`not_a_bundle`, naming the field);
 *  - its bounds are within CLAUDE_TRANSFER_MAX_BOUNDS and the bundle within its own `maxBundleBytes` (`too_large`);
 *  - every file it lists is in the zip with that SHA-256, and the zip holds nothing it does not list
 *    (`checksum_mismatch`); every path is a safe bundle path (`unsafe_path`);
 *  - each JSON part (ledger, runs, transcripts, redactions) matches its schema (`not_a_bundle`, naming the file).
 *
 * `parseBundleFiles` is the pure half (path → bytes in, a checked bundle out), so the checks are tested without a zip.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type * as z from 'zod';
import {
  CLAUDE_TRANSFER_FORMAT,
  CLAUDE_TRANSFER_MAX_BOUNDS,
  CLAUDE_TRANSFER_PATHS,
  CLAUDE_TRANSFER_VERSION,
  isSafeBundlePath,
  type ClaudeLedger,
  type ClaudeTranscript,
  type ClaudeTransferBounds,
  type ClaudeTransferErrorCode,
  type ClaudeTransferManifest,
  type ClaudeTransferRedaction,
  type ClaudeWorkflowRun,
} from '../../../src/api/contract/index.ts';
import {
  claudeLedgerSchema,
  claudeTranscriptSchema,
  claudeTransferManifestSchema,
  claudeTransferRedactionsSchema,
  claudeWorkflowRunSchema,
} from '../../../src/api/worker/http/claude-transfer.ts';
import { ImportRefusal } from '../imports/refusal.ts';
import { extractZip } from '../imports/zip.ts';

export class TransferRefusal extends Error {
  readonly code: ClaudeTransferErrorCode;

  constructor(code: ClaudeTransferErrorCode, message: string) {
    super(message);
    this.name = 'TransferRefusal';
    this.code = code;
  }
}

/** A bundle every check passed. Text files are UTF-8 text; JSON parts are parsed. */
export interface CheckedBundle {
  readonly manifest: ClaudeTransferManifest;
  /** SHA-256 of the manifest's bytes: the same export applied twice has the same one. */
  readonly sha256: string;
  /** Every file but the manifest, as text, by bundle path. */
  readonly files: ReadonlyMap<string, string>;
  readonly ledger: ClaudeLedger | null;
  readonly runs: readonly { readonly run: ClaudeWorkflowRun; readonly script: string | null }[];
  readonly transcripts: readonly ClaudeTranscript[];
  readonly redactions: readonly ClaudeTransferRedaction[];
}

const P = CLAUDE_TRANSFER_PATHS;
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function issueOf(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) return 'it is not valid';
  const where = issue.path.map(String).join('.');
  return where === '' ? issue.message : `${where}: ${issue.message}`;
}

function jsonOf(bytes: Uint8Array | undefined, name: string): unknown {
  if (bytes === undefined) return undefined;
  try {
    return JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown;
  } catch {
    throw new TransferRefusal('not_a_bundle', `The bundle's ${name} is not JSON.`);
  }
}

function checked<T>(schema: z.ZodType<T>, value: unknown, name: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new TransferRefusal(
      'not_a_bundle',
      `The bundle's ${name} does not match format v1 (${issueOf(result.error)}).`,
    );
  }
  return result.data;
}

const BOUND_KEYS = Object.keys(CLAUDE_TRANSFER_MAX_BOUNDS) as (keyof ClaudeTransferBounds)[];

/** Checks a bundle given as its files (bundle path → bytes, `manifest.json` included). */
export function parseBundleFiles(entries: ReadonlyMap<string, Uint8Array>): CheckedBundle {
  for (const name of entries.keys()) {
    if (!isSafeBundlePath(name)) throw new TransferRefusal('unsafe_path', `The bundle names an unsafe path (${name}).`);
  }
  const manifestBytes = entries.get(P.manifest);
  if (manifestBytes === undefined) {
    throw new TransferRefusal(
      'not_a_bundle',
      'That zip is not a Claude Code transfer bundle (it has no manifest.json).',
    );
  }
  const raw = jsonOf(manifestBytes, P.manifest);
  const head = (typeof raw === 'object' && raw !== null ? raw : {}) as { format?: unknown; version?: unknown };
  if (head.format !== CLAUDE_TRANSFER_FORMAT) {
    throw new TransferRefusal(
      'not_a_bundle',
      `That zip is not a Claude Code transfer bundle (its format is not "${CLAUDE_TRANSFER_FORMAT}").`,
    );
  }
  if (head.version !== CLAUDE_TRANSFER_VERSION) {
    throw new TransferRefusal(
      'unsupported_version',
      `The bundle is format version ${String(head.version)}; this app reads version ${String(CLAUDE_TRANSFER_VERSION)}. Export it again with this app's \`cuck transfer\`.`,
    );
  }
  const manifest = checked(claudeTransferManifestSchema, raw, P.manifest) as ClaudeTransferManifest;
  for (const key of BOUND_KEYS) {
    if (manifest.bounds[key] > CLAUDE_TRANSFER_MAX_BOUNDS[key]) {
      throw new TransferRefusal('too_large', `The bundle's bound ${key} is past the most this app accepts.`);
    }
  }
  let total = 0;
  for (const bytes of entries.values()) total += bytes.length;
  if (total > manifest.bounds.maxBundleBytes) {
    throw new TransferRefusal('too_large', `The bundle holds ${String(total)} bytes, past its own bound.`);
  }
  const listed = new Set<string>();
  const files = new Map<string, string>();
  for (const file of manifest.files) {
    const bytes = entries.get(file.path);
    if (bytes === undefined) {
      throw new TransferRefusal('checksum_mismatch', `The bundle lists ${file.path}, but the zip does not hold it.`);
    }
    if (bytes.length !== file.bytes || sha256(bytes) !== file.sha256) {
      throw new TransferRefusal('checksum_mismatch', `${file.path} does not match its checksum in the manifest.`);
    }
    listed.add(file.path);
    files.set(file.path, Buffer.from(bytes).toString('utf8'));
  }
  for (const name of entries.keys()) {
    if (name !== P.manifest && !listed.has(name)) {
      throw new TransferRefusal('checksum_mismatch', `The zip holds ${name}, which the manifest does not list.`);
    }
  }
  const bytesOf = (name: string): Uint8Array | undefined => entries.get(name);
  const ledgerRaw = jsonOf(bytesOf(P.ledger), P.ledger);
  const ledger = ledgerRaw === undefined ? null : (checked(claudeLedgerSchema, ledgerRaw, P.ledger) as ClaudeLedger);
  const runs: { run: ClaudeWorkflowRun; script: string | null }[] = [];
  const transcripts: ClaudeTranscript[] = [];
  for (const name of [...listed].sort()) {
    const parts = name.split('/');
    if (parts[0] === P.workflowsDir && parts.length === 3 && parts[2] === 'run.json') {
      const run = checked(claudeWorkflowRunSchema, jsonOf(bytesOf(name), name), name) as ClaudeWorkflowRun;
      if (run.script !== null && !files.has(run.script)) {
        throw new TransferRefusal('checksum_mismatch', `${name} names a script the bundle does not hold.`);
      }
      runs.push({ run, script: run.script === null ? null : (files.get(run.script) ?? null) });
    } else if (parts[0] === P.transcriptsDir && parts.length === 2 && name.endsWith('.json')) {
      transcripts.push(checked(claudeTranscriptSchema, jsonOf(bytesOf(name), name), name));
    }
  }
  const redactionsRaw = jsonOf(bytesOf(P.redactions), P.redactions);
  const redactions =
    redactionsRaw === undefined
      ? []
      : (checked(claudeTransferRedactionsSchema, redactionsRaw, P.redactions) as readonly ClaudeTransferRedaction[]);
  return { manifest, sha256: sha256(manifestBytes), files, ledger, runs, transcripts, redactions };
}

async function walk(root: string, relative = ''): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(path.join(root, relative), { withFileTypes: true })) {
    const name = relative === '' ? entry.name : `${relative}/${entry.name}`;
    if (entry.isDirectory()) out.push(...(await walk(root, name)));
    else if (entry.isFile()) out.push(name);
  }
  return out;
}

/**
 * Checks the bundle zip at `zipPath`, unpacked into `scratch` (an empty folder the caller owns and removes). The
 * unzip's own refusals become this format's codes: an escaping or linked entry is `unsafe_path`, anything else that
 * is not a readable zip `not_a_bundle`, past the caps `too_large`.
 */
export async function readBundle(zipPath: string, scratch: string): Promise<CheckedBundle> {
  const size = (await stat(zipPath)).size;
  if (size > CLAUDE_TRANSFER_MAX_BOUNDS.maxBundleBytes) {
    throw new TransferRefusal('too_large', 'The bundle is larger than this app accepts.');
  }
  try {
    await extractZip(zipPath, scratch, {
      maxEntries: 50_000,
      maxBytes: CLAUDE_TRANSFER_MAX_BOUNDS.maxBundleBytes,
      maxRatio: 200,
    });
  } catch (error) {
    if (!(error instanceof ImportRefusal)) throw error;
    if (error.code === 'archive_bomb' || error.code === 'archive_too_large') {
      throw new TransferRefusal('too_large', error.message);
    }
    const unsafe = /escape|link|outside|twice|unsafe/i.test(error.message);
    throw new TransferRefusal(unsafe ? 'unsafe_path' : 'not_a_bundle', `The bundle was refused: ${error.message}`);
  }
  const entries = new Map<string, Uint8Array>();
  for (const name of await walk(scratch)) entries.set(name, await readFile(path.join(scratch, ...name.split('/'))));
  return parseBundleFiles(entries);
}
