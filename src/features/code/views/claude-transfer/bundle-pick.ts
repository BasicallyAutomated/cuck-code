/**
 * The transfer form's pick step (D11; src/api/contract/claude-transfer.ts › "Choosing what goes"): the bundle a
 * `transfer export` wrote is read in the browser, every item it holds is listed by part, and the ones the person
 * unchecks are taken OUT of the bundle before it is sent: their files leave the zip, the manifest's file list, parts
 * and counts follow, and each one is recorded in `excluded` with reason `picked`. The engine's checks then see a bundle
 * whose manifest names exactly what it holds. Pure apart from the browser's own `DecompressionStream` and
 * `crypto.subtle`; the rebuilt zip stores its entries (no compression), which the engine's unzip reads.
 */
import {
  CLAUDE_TRANSFER_PATHS as P,
  claudeLedgerCounts,
  claudeTransferShortId,
  type ClaudeLedger,
  type ClaudeTranscript,
  type ClaudeTransferExclusion,
  type ClaudeTransferItemKind,
  type ClaudeTransferManifest,
  type ClaudeWorkflowRun,
} from '../../../../api/contract/index.ts';

/** Why a file is no bundle (machine reasons; the form shows its own copy for any of them). */
export type NotABundleReason = 'no_directory' | 'bad_directory' | 'bad_entry' | 'unsupported_method' | 'no_manifest';

export class NotABundle extends Error {
  override readonly name = 'NotABundle';
  readonly reason: NotABundleReason;

  constructor(reason: NotABundleReason) {
    super(reason);
    this.reason = reason;
  }
}

// ── a small zip reader and writer ─────────────────────────────────────────────────────────────────────────────────

const view = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const utf8 = new TextDecoder();
const encoder = new TextEncoder();

async function inflate(raw: Uint8Array): Promise<Uint8Array> {
  const source = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(raw.slice());
      controller.close();
    },
  });
  const reader = source.pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks: Uint8Array[] = [];
  for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value);
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** A zip's files by name (stored and deflated entries; folders skipped). */
export async function readZip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const data = view(bytes);
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at -= 1)
    if (data.getUint32(at, true) === 0x06054b50) {
      end = at;
      break;
    }
  if (end < 0) throw new NotABundle('no_directory');
  const count = data.getUint16(end + 10, true);
  let at = data.getUint32(end + 16, true);
  const out = new Map<string, Uint8Array>();
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > bytes.length || data.getUint32(at, true) !== 0x02014b50) throw new NotABundle('bad_directory');
    const method = data.getUint16(at + 10, true);
    const size = data.getUint32(at + 20, true);
    const nameLength = data.getUint16(at + 28, true);
    const extra = data.getUint16(at + 30, true);
    const comment = data.getUint16(at + 32, true);
    const local = data.getUint32(at + 42, true);
    const name = utf8.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extra + comment;
    if (name.endsWith('/')) continue;
    if (data.getUint32(local, true) !== 0x04034b50) throw new NotABundle('bad_entry');
    const start = local + 30 + data.getUint16(local + 26, true) + data.getUint16(local + 28, true);
    const raw = bytes.subarray(start, start + size);
    if (method === 0) out.set(name, raw.slice());
    else if (method === 8) out.set(name, await inflate(raw));
    else throw new NotABundle('unsupported_method');
  }
  return out;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A zip of `files` (stored, UTF-8 names, no timestamps), in the order given. */
export function writeZip(files: readonly (readonly [string, Uint8Array])[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, body] of files) {
    const nameBytes = encoder.encode(name);
    const crc = crc32(body);
    const local = new Uint8Array(30 + nameBytes.length);
    const l = view(local);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true);
    l.setUint16(6, 0x0800, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, body.length, true);
    l.setUint32(22, body.length, true);
    l.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    const entry = new Uint8Array(46 + nameBytes.length);
    const c = view(entry);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, body.length, true);
    c.setUint32(24, body.length, true);
    c.setUint16(28, nameBytes.length, true);
    c.setUint32(42, offset, true);
    entry.set(nameBytes, 46);
    parts.push(local, body);
    central.push(entry);
    offset += local.length + body.length;
  }
  const size = central.reduce((sum, entry) => sum + entry.length, 0);
  const end = new Uint8Array(22);
  const e = view(end);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, files.length, true);
  e.setUint16(10, files.length, true);
  e.setUint32(12, size, true);
  e.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of all) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

// ── the items a bundle holds ──────────────────────────────────────────────────────────────────────────────────────

export interface PickItem {
  /** Unique in the bundle (`memory:memory/sources/<slug>/x.md`, `transcript:<id>`…). */
  readonly key: string;
  readonly kind: ClaudeTransferItemKind;
  /** What `--exclude` would name it by: a file name, a session or run id, `ledger`, `inherited-<depth>`. */
  readonly id: string;
  readonly short: string;
  /** The Claude Code folder it came from (a sibling's or a parent's slug); null for the repo's own. */
  readonly sourceSlug: string | null;
  /** Its files in the bundle. */
  readonly paths: readonly string[];
}

/** The parts the pick step lists, in this order. */
export const PICK_KINDS: readonly ClaudeTransferItemKind[] = [
  'memory',
  'plan',
  'transcript',
  'workflow_run',
  'ledger',
  'inherited_instructions',
];

const json = (bytes: Uint8Array | undefined): unknown => {
  if (bytes === undefined) return null;
  try {
    return JSON.parse(utf8.decode(bytes)) as unknown;
  } catch {
    return null;
  }
};

export interface ReadBundle {
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly manifest: ClaudeTransferManifest;
  readonly items: readonly PickItem[];
}

/** Reads a bundle zip and lists its items; NotABundle when it is no transfer bundle. */
export async function readBundle(bytes: Uint8Array): Promise<ReadBundle> {
  const files = await readZip(bytes);
  const manifest = json(files.get(P.manifest)) as ClaudeTransferManifest | null;
  if (manifest?.format !== 'cuck-claude-transfer' || !Array.isArray(manifest.files))
    throw new NotABundle('no_manifest');
  return { files, manifest, items: bundleItems(manifest, [...files.keys()]) };
}

export function bundleItems(manifest: ClaudeTransferManifest, names: readonly string[]): PickItem[] {
  const items: PickItem[] = [];
  const add = (kind: ClaudeTransferItemKind, id: string, paths: readonly string[], sourceSlug: string | null) =>
    items.push({
      key: `${kind}:${paths[0] ?? id}`,
      kind,
      id,
      short: claudeTransferShortId(kind, id),
      sourceSlug,
      paths,
    });
  const sorted = [...names].sort();
  const sources = `${P.memoryDir}/sources/`;
  for (const name of sorted) {
    if (name.startsWith(`${P.memoryDir}/`) && !name.endsWith('/MEMORY.md') && name !== P.memoryIndex) {
      const slug = name.startsWith(sources) ? (name.slice(sources.length).split('/')[0] ?? null) : null;
      add('memory', name.slice(name.lastIndexOf('/') + 1), [name], slug);
    } else if (name.startsWith(`${P.plansDir}/`)) add('plan', name.slice(P.plansDir.length + 1), [name], null);
    else if (name.startsWith(`${P.transcriptsDir}/`) && name.endsWith('.json')) {
      add('transcript', name.slice(P.transcriptsDir.length + 1, -'.json'.length), [name], null);
    } else if (name.startsWith(`${P.workflowsDir}/`) && name.endsWith('/run.json')) {
      const run = name.split('/')[1] ?? '';
      add(
        'workflow_run',
        run,
        sorted.filter((one) => one.startsWith(`${P.workflowsDir}/${run}/`)),
        null,
      );
    }
  }
  if (names.includes(P.ledger)) add('ledger', 'ledger', [P.ledger], null);
  for (const one of manifest.inheritedInstructions ?? [])
    add('inherited_instructions', `inherited-${String(one.depth)}`, [one.path], null);
  return items;
}

const sha256 = async (bytes: Uint8Array): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice()))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');

/** The bundle with `dropped` taken out: files, manifest (files, parts, counts, plans, inherited) and `excluded`. */
export async function withoutItems(bundle: ReadBundle, dropped: readonly PickItem[]): Promise<Uint8Array> {
  const gone = new Set(dropped.flatMap((item) => item.paths));
  const kept = [...bundle.files].filter(([name]) => name !== P.manifest && !gone.has(name));
  const names = kept.map(([name]) => name);
  const under = (prefix: string) => names.filter((name) => name.startsWith(prefix));
  const transcripts = under(`${P.transcriptsDir}/`).map(
    (name) => json(bundle.files.get(name)) as ClaudeTranscript | null,
  );
  const runs = under(`${P.workflowsDir}/`)
    .filter((name) => name.endsWith('/run.json'))
    .map((name) => json(bundle.files.get(name)) as ClaudeWorkflowRun | null);
  const ledger = names.includes(P.ledger) ? (json(bundle.files.get(P.ledger)) as ClaudeLedger | null) : null;
  const m = bundle.manifest;
  const inherited = (m.inheritedInstructions ?? []).filter((one) => !gone.has(one.path));
  const memoryNotes = under(`${P.memoryDir}/`).filter((name) => !name.endsWith('/MEMORY.md'));
  const excluded: ClaudeTransferExclusion[] = [
    ...(m.excluded ?? []),
    ...dropped.map((item) => ({
      kind: item.kind,
      id: item.id,
      reason: 'picked' as const,
      pattern: null,
      sourceSlug: item.sourceSlug,
    })),
  ];
  const files = await Promise.all(
    kept
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(async ([path, bytes]) => ({ path, bytes: bytes.length, sha256: await sha256(bytes) })),
  );
  const manifest: ClaudeTransferManifest = {
    ...m,
    parts: {
      ...m.parts,
      memory: memoryNotes.length > 0,
      instructions: under(`${P.instructionsDir}/`).length > 0 || inherited.length > 0,
      plans: under(`${P.plansDir}/`).length > 0,
      ledger: ledger !== null,
      workflows: runs.length > 0,
      transcripts: transcripts.length > 0,
    },
    counts: {
      ...m.counts,
      memoryFiles: memoryNotes.length,
      plans: under(`${P.plansDir}/`).length,
      ledger: ledger === null ? { done: 0, inProgress: 0, open: 0 } : claudeLedgerCounts(ledger.lines),
      workflowRuns: runs.length,
      agents: runs.reduce((sum, run) => sum + (run?.agents.length ?? 0), 0),
      transcripts: transcripts.length,
      turns: transcripts.reduce((sum, one) => sum + (one?.turns.length ?? 0), 0),
    },
    plans: m.plans.filter((plan) => !gone.has(plan.path)),
    files,
    excluded,
    inheritedInstructions: inherited,
  };
  const manifestBytes = encoder.encode(`${JSON.stringify(manifest, null, 2)}\n`);
  return writeZip([[P.manifest, manifestBytes], ...kept]);
}
