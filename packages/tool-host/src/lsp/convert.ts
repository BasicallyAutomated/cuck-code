/**
 * Translating between the protocol's shapes (./../protocol/lsp.ts: root-relative paths, 1-based positions) and
 * LSP's (file URIs, 0-based positions, numeric kinds and severities). Environment-neutral: no Node imports, so the
 * same functions serve any backend.
 */
import type { LspDiagnostic, LspLocation, LspRange, LspSeverity, LspSymbol } from '../protocol/lsp.ts';
import { LSP_LIMITS } from '../protocol/lsp.ts';
import type { Json } from './jsonrpc.ts';

/** A folder or file as forward-slash text, without a trailing slash (a Windows drive letter lower-cased). */
export function slashPath(absolute: string): string {
  let out = absolute.replace(/\\/g, '/');
  if (/^[A-Za-z]:/.test(out)) out = out.slice(0, 1).toLowerCase() + out.slice(1);
  return out.length > 1 ? out.replace(/\/+$/, '') : out;
}

/** `/a/b c.ts` → `file:///a/b%20c.ts`; `C:\x\y.ts` → `file:///c%3A/x/y.ts` (each segment percent-encoded). */
export function fileUri(absolute: string): string {
  const path = slashPath(absolute);
  const segments = (path.startsWith('/') ? path.slice(1) : path)
    .split('/')
    .map((segment) => encodeURIComponent(segment));
  return `file:///${segments.join('/')}`;
}

/** The absolute forward-slash path a `file:` URI names; null for any other scheme or a malformed one. */
export function uriPath(uri: string): string | null {
  if (!uri.startsWith('file://')) return null;
  let rest = uri.slice('file://'.length);
  const hostEnd = rest.indexOf('/');
  if (hostEnd !== 0) return null; // a UNC host or no path: never inside a project root
  rest = rest.slice(hostEnd);
  let decoded: string;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    return null;
  }
  if (/^\/[A-Za-z]:/.test(decoded)) decoded = decoded.slice(1);
  return slashPath(decoded);
}

/** Which roots a URI may lie under (the root as given and as resolved), and whether case is ignored (Windows). */
export interface RootSpec {
  readonly roots: readonly string[];
  readonly caseInsensitive: boolean;
}

/** The root-relative path of a `file:` URI, or null when it lies outside every root (or is not a file URI). */
export function relativeOf(uri: string, spec: RootSpec): string | null {
  const absolute = uriPath(uri);
  if (absolute === null) return null;
  const fold = (text: string) => (spec.caseInsensitive ? text.toLowerCase() : text);
  for (const rootText of spec.roots) {
    const root = slashPath(rootText);
    if (fold(absolute) === fold(root)) return '.';
    const prefix = `${root}/`;
    if (!fold(absolute).startsWith(fold(prefix))) continue;
    const rel = absolute.slice(prefix.length);
    if (rel === '' || rel.split('/').some((part) => part === '..' || part === '.' || part === '')) return null;
    return rel;
  }
  return null;
}

type Obj = Readonly<Record<string, Json>>;

export function asObject(value: Json | undefined): Obj | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Obj) : null;
}

function int(value: Json | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

/** LSP's 0-based `{ start, end }` → the protocol's 1-based range; null when malformed. */
export function rangeOf(value: Json | undefined): LspRange | null {
  const range = asObject(value);
  const start = asObject(range?.['start']);
  const end = asObject(range?.['end']);
  if (start === null || end === null) return null;
  return {
    start: { line: int(start['line']) + 1, column: int(start['character']) + 1 },
    end: { line: int(end['line']) + 1, column: int(end['character']) + 1 },
  };
}

/** The protocol's 1-based position → LSP's. */
export function lspPosition(line: number, column: number): { readonly line: number; readonly character: number } {
  return { line: line - 1, character: column - 1 };
}

/**
 * Locations from a definition or references answer (`Location`, `Location[]`, `LocationLink[]` or null), inside
 * the root only; the rest counted.
 */
export function locationsOf(
  value: Json,
  spec: RootSpec,
  limit: number,
): { readonly locations: LspLocation[]; readonly outsideRoot: number; readonly truncated: boolean } {
  const items: readonly Json[] = value === null ? [] : Array.isArray(value) ? value : [value];
  const locations: LspLocation[] = [];
  const seen = new Set<string>();
  let outsideRoot = 0;
  let truncated = false;
  for (const item of items) {
    const object = asObject(item);
    if (object === null) continue;
    const uri = object['targetUri'] ?? object['uri'];
    const range = rangeOf(object['targetSelectionRange'] ?? object['targetRange'] ?? object['range']);
    if (typeof uri !== 'string' || range === null) continue;
    const path = relativeOf(uri, spec);
    if (path === null) {
      outsideRoot += 1;
      continue;
    }
    const key = `${path}:${String(range.start.line)}:${String(range.start.column)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (locations.length >= limit) {
      truncated = true;
      continue;
    }
    locations.push({ path, range });
  }
  return { locations, outsideRoot, truncated };
}

const SYMBOL_KINDS = [
  'file',
  'module',
  'namespace',
  'package',
  'class',
  'method',
  'property',
  'field',
  'constructor',
  'enum',
  'interface',
  'function',
  'variable',
  'constant',
  'string',
  'number',
  'boolean',
  'array',
  'object',
  'key',
  'null',
  'enumMember',
  'struct',
  'event',
  'operator',
  'typeParameter',
] as const;

export function symbolKind(value: Json | undefined): string {
  const index = typeof value === 'number' ? value - 1 : -1;
  return SYMBOL_KINDS[index] ?? 'unknown';
}

/** `DocumentSymbol[]` (a tree) or `SymbolInformation[]` (flat) → depth-first symbols. */
export function symbolsOf(value: Json): { readonly symbols: LspSymbol[]; readonly truncated: boolean } {
  const out: LspSymbol[] = [];
  let truncated = false;
  const visit = (items: readonly Json[], container: string | null, depth: number): void => {
    for (const item of items) {
      const object = asObject(item);
      if (object === null || typeof object['name'] !== 'string') continue;
      const location = asObject(object['location']);
      const range = rangeOf(object['range'] ?? location?.['range']);
      if (range === null) continue;
      if (out.length >= LSP_LIMITS.maxSymbols) {
        truncated = true;
        return;
      }
      const ownContainer = typeof object['containerName'] === 'string' ? object['containerName'] : container;
      out.push({
        name: object['name'],
        kind: symbolKind(object['kind']),
        detail: typeof object['detail'] === 'string' && object['detail'] !== '' ? object['detail'] : null,
        range,
        selection: rangeOf(object['selectionRange']) ?? range,
        container: ownContainer === '' ? null : ownContainer,
        depth,
      });
      const children = object['children'];
      if (Array.isArray(children)) visit(children, object['name'], depth + 1);
    }
  };
  visit(Array.isArray(value) ? value : [], null, 0);
  return { symbols: out, truncated };
}

const SEVERITIES: readonly LspSeverity[] = ['error', 'warning', 'information', 'hint'];

/** One `publishDiagnostics` entry; null when malformed. */
export function diagnosticOf(value: Json): LspDiagnostic | null {
  const object = asObject(value);
  const range = rangeOf(object?.['range']);
  if (object === null || range === null || typeof object['message'] !== 'string') return null;
  const severity = typeof object['severity'] === 'number' ? SEVERITIES[object['severity'] - 1] : undefined;
  const code = object['code'];
  return {
    range,
    severity: severity ?? 'error',
    message: object['message'].slice(0, 2_000),
    source: typeof object['source'] === 'string' ? object['source'] : null,
    code: typeof code === 'string' ? code : typeof code === 'number' ? String(code) : null,
  };
}

/** A hover's `contents` (MarkupContent, MarkedString or MarkedString[]) as one text. */
export function hoverText(value: Json): string | null {
  const flatten = (item: Json): string => {
    if (typeof item === 'string') return item;
    const object = asObject(item);
    if (object === null) return Array.isArray(item) ? item.map(flatten).filter(Boolean).join('\n\n') : '';
    const text = object['value'];
    if (typeof text !== 'string') return '';
    const language = object['language'];
    return typeof language === 'string' ? `\`\`\`${language}\n${text}\n\`\`\`` : text;
  };
  const text = flatten(asObject(value)?.['contents'] ?? null).trim();
  return text === '' ? null : text.slice(0, LSP_LIMITS.maxHoverChars);
}
