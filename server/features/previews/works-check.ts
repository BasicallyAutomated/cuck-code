/**
 * "Works as a page / needs a service" (docs/w0/A0.6-preview-origin.md): what the server checks in a build before it
 * offers Publish. A published build runs at an OPAQUE origin, so some things never work there whatever the hub does;
 * the check reads the build's own text for them and answers a verdict plus each finding (file and line).
 *
 *   blocks  url-worker (a Worker from a URL fails at an opaque origin), shared-array-buffer (threads need a service),
 *           indexeddb-open (IndexedDB is refused; no shim), root-absolute (an asset path from the server's root
 *           escapes the page's path), no-index (nothing to open)
 *   warns   indexeddb (mentioned, maybe feature-detected), service-worker, document-cookie (throws), hub-api (a call to
 *           the hub's API cannot carry the viewer), module-worker (Chromium refuses a module worker from a blob)
 *   notes   local-storage (works through the page's storage shim)
 *
 * It is a reading, not a run: it can miss what is computed at run time, and say so in the dialog.
 */

export type WorksSeverity = 'blocks' | 'warns' | 'notes';

export type WorksCode =
  | 'url-worker'
  | 'shared-array-buffer'
  | 'indexeddb-open'
  | 'root-absolute'
  | 'no-index'
  | 'indexeddb'
  | 'service-worker'
  | 'document-cookie'
  | 'hub-api'
  | 'module-worker'
  | 'local-storage';

export interface WorksFinding {
  readonly code: WorksCode;
  readonly severity: WorksSeverity;
  /** The file (bundle-relative, `/`-separated); empty for the whole build (`no-index`). */
  readonly file: string;
  /** 1-based; null for the whole file. */
  readonly line: number | null;
}

export interface WorksCheck {
  readonly verdict: 'page' | 'service';
  readonly findings: readonly WorksFinding[];
  /** Files read (text files under the size cap) and files skipped (binary or too large). */
  readonly scanned: number;
  readonly skipped: number;
}

interface Rule {
  readonly code: WorksCode;
  readonly severity: WorksSeverity;
  readonly pattern: RegExp;
  /** Only in these files (default: scripts and pages). */
  readonly html?: boolean;
}

const RULES: readonly Rule[] = [
  {
    code: 'url-worker',
    severity: 'blocks',
    pattern: /new\s+(?:Shared)?Worker\s*\(\s*(?:new\s+URL\s*\(|['"`](?!blob:|data:))/,
  },
  { code: 'shared-array-buffer', severity: 'blocks', pattern: /\bnew\s+SharedArrayBuffer\b|\bAtomics\.wait\b/ },
  { code: 'indexeddb-open', severity: 'blocks', pattern: /\bindexedDB\s*\.\s*open\s*\(/ },
  { code: 'root-absolute', severity: 'blocks', pattern: /\s(?:src|href)\s*=\s*["']\/(?!\/)/i, html: true },
  { code: 'indexeddb', severity: 'warns', pattern: /\bindexedDB\b/ },
  { code: 'service-worker', severity: 'warns', pattern: /\bserviceWorker\s*\.\s*register\s*\(/ },
  { code: 'document-cookie', severity: 'warns', pattern: /\bdocument\s*\.\s*cookie\b/ },
  { code: 'hub-api', severity: 'warns', pattern: /fetch\s*\(\s*['"`]\/v1\// },
  { code: 'module-worker', severity: 'warns', pattern: /type\s*:\s*['"]module['"][^)]{0,80}\)/ },
  { code: 'local-storage', severity: 'notes', pattern: /\blocalStorage\b/ },
];

const SCRIPT = /\.(?:m?js|cjs)$/i;
const PAGE = /\.html?$/i;
/** A file larger than this is not read (it is counted as skipped). */
export const MAX_SCANNED_FILE = 8 * 1024 * 1024;
const MAX_FINDINGS = 60;

export interface BuildFile {
  /** Bundle-relative, `/`-separated. */
  readonly path: string;
  readonly size: number;
}

/** Checks a build: `read` answers a file's text (only called for scripts and pages under the size cap). */
export async function checkBuild(
  files: readonly BuildFile[],
  read: (path: string) => Promise<string>,
): Promise<WorksCheck> {
  const findings: WorksFinding[] = [];
  let scanned = 0;
  let skipped = 0;
  if (!files.some((file) => file.path === 'index.html')) {
    findings.push({ code: 'no-index', severity: 'blocks', file: '', line: null });
  }
  for (const file of files) {
    const isPage = PAGE.test(file.path);
    if (!isPage && !SCRIPT.test(file.path)) continue;
    if (file.size > MAX_SCANNED_FILE) {
      skipped += 1;
      continue;
    }
    scanned += 1;
    const lines = (await read(file.path)).split('\n');
    for (const rule of RULES) {
      if (rule.html === true && !isPage) continue;
      // The weaker form of a finding already reported in this file is not repeated (indexedDB.open, then indexedDB).
      if (rule.code === 'indexeddb' && findings.some((f) => f.file === file.path && f.code === 'indexeddb-open'))
        continue;
      const at = lines.findIndex((line) => rule.pattern.test(line));
      if (at === -1) continue;
      if (findings.length < MAX_FINDINGS) {
        findings.push({ code: rule.code, severity: rule.severity, file: file.path, line: at + 1 });
      }
    }
  }
  return {
    verdict: findings.some((finding) => finding.severity === 'blocks') ? 'service' : 'page',
    findings,
    scanned,
    skipped,
  };
}
