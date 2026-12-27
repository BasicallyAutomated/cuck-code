/**
 * Tagging files and symbols with systems (design § 7.4). Pure: ./jobs.ts loads what it reads and writes what it
 * answers. Each assignment records its layer (`source`), how sure it is (`confidence`) and why (`evidence`):
 *
 *   1 path rules   home: the most specific matching home rule (a person's rule wins a tie); touches: as written
 *                  (1.0 a person's rule, 0.95 a detected one); an import-spec rule touches a file importing it
 *   2 imports      F imports G across systems: F touches home(G) and G touches home(F), 0.5 + 0.1 × min(edges, 5)
 *   3 references   a call or reference between symbols of different systems tags both symbols, and both files (a
 *                  file touches what its functions call or are called from), 0.4 + 0.1 × min(n, 5); a reference
 *                  resolved only by a guess (unique name, suffix, fuzzy: below SURE_REFERENCE) stays under the scope
 *                  cut (GUESSED_TOUCH), so a common name never puts a file in another system's scope
 *   4 docs         a doc naming a system (its key, an alias, a distinctive name or a root path) twice touches it, 0.6;
 *                  and a system's own doc CLAIMS the files it names (a unique path, or a distinctive symbol's one file):
 *                  each touches the doc's system, 0.6 (./claims.ts: DI-reached shared services join their module)
 *   5 co-change    a file changed with system S's files in ≥ 3 commits touches S, 0.3 + ratio × 0.4
 *   7 person       added (1.0) or removed: a removal is a tombstone (confidence 0) that blocks every automatic layer
 *
 * A touch toward the file's own home or one of its ancestors says nothing (launchsite already lies in `server`), so
 * it is not written. A file that touches more than MAX_SCOPED_TOUCHES systems (a hub utility every system imports)
 * keeps its strongest ones in scope and the rest just under the cut: they stay listed (what_touches), and narrowing
 * a search to one system still narrows. Layer 6 (an LLM for files nothing placed) is not built: such files are counted as untagged.
 */
import type {
  AssignmentSource,
  KnowledgeSystemStatus,
  SystemRole,
} from '../../../../src/api/contract/knowledge-index.ts';
import { runSteps } from '../../../core/jobs/yield.ts';
import { docClaims } from './claims.ts';
import { matchesGlob, pathGlobsOf, specificity, type RuleLike } from './rules.ts';

export interface TagFile {
  readonly id: string;
  readonly path: string;
  readonly isDoc: boolean;
}

export interface TagSystem {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly status: KnowledgeSystemStatus;
  readonly parentId: string | null;
  readonly aliases: readonly string[];
  readonly rules: readonly RuleLike[];
}

export interface TagInput {
  readonly files: readonly TagFile[];
  readonly systems: readonly TagSystem[];
  /** Resolved file → file imports. */
  readonly imports: readonly { readonly from: string; readonly to: string; readonly count: number }[];
  /** Each file's import specifiers as written (for import-spec rules). */
  readonly importSpecs: ReadonlyMap<string, readonly string[]>;
  /** Resolved symbol → symbol calls and references, with their files. */
  readonly references: readonly {
    readonly fromSymbol: string;
    readonly fromFile: string;
    readonly toSymbol: string;
    readonly toFile: string;
    readonly count: number;
    /** How sure the resolution is (../symbols/resolve.ts RESOLUTION_CONFIDENCE); absent: sure. */
    readonly confidence?: number;
  }[];
  /** A doc file's text, by file id. */
  readonly docText: ReadonlyMap<string, string>;
  /** Distinctive exported symbol names, each with the one file defining it (./claims.ts › isDistinctiveName). */
  readonly definitions?: ReadonlyMap<string, string>;
  /** Paths changed together, one list per commit (already without commits touching too many files). */
  readonly commits: readonly (readonly string[])[];
  /** A person's marks: additions (confidence 1) and removals (confidence 0, a tombstone). */
  readonly person: readonly Assignment[];
}

export interface Assignment {
  readonly itemType: 'file' | 'symbol';
  readonly itemId: string;
  readonly systemId: string;
  readonly role: SystemRole;
  readonly source: AssignmentSource;
  readonly confidence: number;
  readonly evidence: string | null;
}

export const PERSON_RULE_CONFIDENCE = 1;
export const DETECTED_RULE_CONFIDENCE = 0.95;
export const DOC_MENTION_CONFIDENCE = 0.6;
/** A file a system's own doc names (a unique path, or the one file defining a distinctive symbol). */
export const DOC_CLAIM_CONFIDENCE = 0.6;
/** A doc mentions a system at least this often to touch it. */
export const DOC_MENTIONS = 2;
/** A file changed with a system in at least this many commits touches it. */
export const CO_CHANGE_COMMITS = 3;
/** A reference resolved at this confidence or above (import map, same file, same module) is sure. */
export const SURE_REFERENCE = 0.8;
/** The confidence of touches kept under the scope cut (SCOPE_MIN_CONFIDENCE is 0.5: ./tokens.ts). */
export const UNDER_SCOPE = 0.45;
/** A file is in at most this many other systems' scopes by automatic touches (the strongest kept). */
export const MAX_SCOPED_TOUCHES = 12;

const edgeConfidence = (base: number, count: number): number =>
  Math.round((base + 0.1 * Math.min(count, 5)) * 100) / 100;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * What a doc must say to mention a system: its distinctive words and root paths (any case), and its name when the
 * name is distinctive (`Launch Site`, `CutCor`: case-sensitive). Empty: the system has nothing a doc could name.
 */
export function mentionPatterns(system: TagSystem): RegExp[] {
  const words = [system.key.replace(/^plugin:/, ''), ...system.aliases].filter(
    // A short plain word (`files`, `auth`, `ui`) is mostly the word, not the system: only its paths count.
    (word) => word.length >= 8 || /[-:0-9]/.test(word),
  );
  const roots = pathGlobsOf(system.rules, [system.key, ...system.aliases])
    .home.map((rule) => rule.glob.replace(/\/\*\*$/, ''))
    .filter((root) => root.includes('/') && !/[*?{]/.test(root));
  const insensitive = [
    ...words.map((word) => `(?<![\\w/-])${escapeRegExp(word)}(?![\\w-])`),
    ...roots.map(escapeRegExp),
  ];
  const names = /[A-Z][a-z]+[A-Z]|\s/.test(system.name) ? [`(?<!\\w)${escapeRegExp(system.name)}(?!\\w)`] : [];
  return [
    ...(insensitive.length === 0 ? [] : [new RegExp(insensitive.join('|'), 'gi')]),
    ...(names.length === 0 ? [] : [new RegExp(names.join('|'), 'g')]),
  ];
}

/** Every automatic assignment of `input`, computed in one go (the tests; the job runs `assignmentSteps` yielding). */
export function computeAssignments(input: TagInput): Assignment[] {
  return runSteps(assignmentSteps(input));
}

/**
 * `computeAssignments` as steps: it yields once per item of each outer loop, so the tag job (./jobs.ts) gives the
 * event loop a turn while a large project (AutoHUB: 18,000 files, 245,000 references) is tagged.
 */
export function* assignmentSteps(input: TagInput): Generator<void, Assignment[]> {
  const active = input.systems.filter((system) => system.status !== 'ignored');
  const byId = new Map(active.map((system) => [system.id, system]));
  const ancestors = (id: string): Set<string> => {
    const out = new Set<string>();
    let current = byId.get(id)?.parentId ?? null;
    while (current !== null && !out.has(current)) {
      out.add(current);
      current = byId.get(current)?.parentId ?? null;
    }
    return out;
  };
  const ancestorCache = new Map<string, Set<string>>();
  const ancestorsOf = (id: string) => {
    let known = ancestorCache.get(id);
    if (known === undefined) {
      known = ancestors(id);
      ancestorCache.set(id, known);
    }
    return known;
  };
  /** A touch from `home` toward `system` says something: not its own home, not an ancestor of it. */
  const meaningful = (home: string | null, system: string) =>
    system !== home && (home === null || !ancestorsOf(home).has(system));

  const tombstones = new Set(
    input.person
      .filter((mark) => mark.confidence === 0)
      .map((mark) => `${mark.itemType}:${mark.itemId}:${mark.systemId}`),
  );
  const out = new Map<string, Assignment>();
  const add = (assignment: Assignment) => {
    if (!byId.has(assignment.systemId)) return;
    if (tombstones.has(`${assignment.itemType}:${assignment.itemId}:${assignment.systemId}`)) return;
    const key = `${assignment.itemType}:${assignment.itemId}:${assignment.systemId}:${assignment.source}`;
    const known = out.get(key);
    if (known === undefined || known.confidence < assignment.confidence) out.set(key, assignment);
  };

  // Layer 1: path rules.
  const globs = active.map((system) => ({ system, ...pathGlobsOf(system.rules, [system.key, ...system.aliases]) }));
  const home = new Map<string, string>();
  const personHome = new Map(
    input.person
      .filter((mark) => mark.itemType === 'file' && mark.role === 'home' && mark.confidence > 0)
      .map((mark) => [mark.itemId, mark.systemId]),
  );
  for (const file of input.files) {
    yield;
    let best: { system: TagSystem; rank: number; person: boolean; length: number } | null = null;
    for (const entry of globs) {
      if (entry.exclude.some((glob) => matchesGlob(glob, file.path))) continue;
      for (const rule of entry.home) {
        if (!matchesGlob(rule.glob, file.path)) continue;
        const candidate = {
          system: entry.system,
          rank: specificity(rule.glob),
          person: rule.source === 'person',
          length: rule.glob.length,
        };
        if (
          best === null ||
          candidate.rank > best.rank ||
          (candidate.rank === best.rank && candidate.person && !best.person) ||
          (candidate.rank === best.rank && candidate.person === best.person && candidate.length > best.length)
        )
          best = candidate;
      }
      for (const rule of entry.touches) {
        if (!matchesGlob(rule.glob, file.path)) continue;
        add({
          itemType: 'file',
          itemId: file.id,
          systemId: entry.system.id,
          role: 'touches',
          source: 'path-rule',
          confidence: rule.source === 'person' ? PERSON_RULE_CONFIDENCE : DETECTED_RULE_CONFIDENCE,
          evidence: `matches ${rule.glob}`,
        });
      }
    }
    const chosen = personHome.get(file.id) ?? best?.system.id;
    if (best !== null && chosen === best.system.id && !tombstones.has(`file:${file.id}:${best.system.id}`)) {
      home.set(file.id, best.system.id);
      add({
        itemType: 'file',
        itemId: file.id,
        systemId: best.system.id,
        role: 'home',
        source: 'path-rule',
        confidence: best.person ? PERSON_RULE_CONFIDENCE : DETECTED_RULE_CONFIDENCE,
        evidence: null,
      });
    } else if (chosen !== undefined) home.set(file.id, chosen);
  }
  for (const [fileId, specs] of input.importSpecs) {
    yield;
    for (const entry of globs) {
      for (const rule of entry.system.rules) {
        if (rule.kind !== 'import-spec' || !specs.some((spec) => matchesGlob(rule.pattern, spec))) continue;
        if (!meaningful(home.get(fileId) ?? null, entry.system.id)) continue;
        add({
          itemType: 'file',
          itemId: fileId,
          systemId: entry.system.id,
          role: 'touches',
          source: 'path-rule',
          confidence: rule.source === 'person' ? PERSON_RULE_CONFIDENCE : DETECTED_RULE_CONFIDENCE,
          evidence: `imports ${rule.pattern}`,
        });
      }
    }
  }

  // Layer 2: the import graph.
  const pathOf = new Map(input.files.map((file) => [file.id, file.path]));
  const outward = new Map<string, { count: number; example: string }>();
  const inward = new Map<string, { count: number; example: string }>();
  for (const edge of input.imports) {
    yield;
    const from = home.get(edge.from) ?? null;
    const to = home.get(edge.to) ?? null;
    if (from === null || to === null || from === to) continue;
    if (meaningful(from, to)) {
      const key = `${edge.from}|${to}`;
      const known = outward.get(key) ?? { count: 0, example: pathOf.get(edge.to) ?? '' };
      known.count += 1;
      outward.set(key, known);
    }
    if (meaningful(to, from)) {
      const key = `${edge.to}|${from}`;
      const known = inward.get(key) ?? { count: 0, example: pathOf.get(edge.from) ?? '' };
      known.count += 1;
      inward.set(key, known);
    }
  }
  for (const [key, value] of outward) {
    const [fileId = '', systemId = ''] = key.split('|');
    add({
      itemType: 'file',
      itemId: fileId,
      systemId,
      role: 'touches',
      source: 'import-graph',
      confidence: edgeConfidence(0.5, value.count),
      evidence: `imports ${value.example}${value.count > 1 ? ` (+${String(value.count - 1)} more)` : ''}`,
    });
  }
  for (const [key, value] of inward) {
    const [fileId = '', systemId = ''] = key.split('|');
    add({
      itemType: 'file',
      itemId: fileId,
      systemId,
      role: 'touches',
      source: 'import-graph',
      confidence: edgeConfidence(0.5, value.count),
      evidence: `imported by ${value.example}${value.count > 1 ? ` (+${String(value.count - 1)} more)` : ''}`,
    });
  }

  // Layer 3: references between symbols of different systems.
  const symbolTouches = new Map<string, { count: number; other: string; sure: boolean }>();
  // A file's symbols' references lifted to the file: a file whose function another system calls touches it, also
  // when that system imports it through a barrel (`@autohub/shared` → index.ts) the import graph cannot see past.
  const fileTouches = new Map<string, { count: number; other: string; file: string; sure: boolean }>();
  for (const ref of input.references) {
    yield;
    const from = home.get(ref.fromFile) ?? null;
    const to = home.get(ref.toFile) ?? null;
    if (from === null || to === null || from === to) continue;
    for (const [symbol, file, own, other] of [
      [ref.fromSymbol, ref.fromFile, from, to],
      [ref.toSymbol, ref.toFile, to, from],
    ] as const) {
      // A person who took a system off a file took it off the file's symbols too.
      if (!meaningful(own, other) || tombstones.has(`file:${file}:${other}`)) continue;
      const sure = (ref.confidence ?? 1) >= SURE_REFERENCE;
      const key = `${symbol}|${other}`;
      const known = symbolTouches.get(key) ?? { count: 0, other, sure: false };
      known.count += ref.count;
      known.sure ||= sure;
      symbolTouches.set(key, known);
      const fileKey = `${file}|${other}`;
      const lifted = fileTouches.get(fileKey) ?? { count: 0, other, file, sure: false };
      lifted.count += ref.count;
      lifted.sure ||= sure;
      fileTouches.set(fileKey, lifted);
    }
  }
  for (const value of fileTouches.values())
    add({
      itemType: 'file',
      itemId: value.file,
      systemId: value.other,
      role: 'touches',
      source: 'reference',
      confidence: value.sure ? edgeConfidence(0.4, value.count) : UNDER_SCOPE,
      evidence: `${String(value.count)} call${value.count === 1 ? '' : 's'} across systems by its symbols${value.sure ? '' : ' (resolved by name only)'}`,
    });
  for (const [key, value] of symbolTouches) {
    const [symbolId = ''] = key.split('|');
    add({
      itemType: 'symbol',
      itemId: symbolId,
      systemId: value.other,
      role: 'touches',
      source: 'reference',
      confidence: value.sure ? edgeConfidence(0.4, value.count) : UNDER_SCOPE,
      evidence: `${String(value.count)} reference${value.count === 1 ? '' : 's'} across systems${value.sure ? '' : ' (resolved by name only)'}`,
    });
  }

  // Layer 4: docs naming a system.
  const patterns = active.map((system) => ({ system, patterns: mentionPatterns(system) }));
  for (const [fileId, text] of input.docText) {
    yield;
    const own = home.get(fileId) ?? null;
    const found = new Map<string, number>();
    for (const { system, patterns: forSystem } of patterns) {
      if (forSystem.length === 0 || !meaningful(own, system.id)) continue;
      const mentions = forSystem.reduce((sum, pattern) => sum + (text.match(pattern)?.length ?? 0), 0);
      if (mentions >= DOC_MENTIONS) found.set(system.id, mentions);
    }
    // `apps/server/src/modules/buildbooks` names buildbooks; that it also lies in `server` says nothing more.
    const implied = new Set([...found.keys()].flatMap((id) => [...ancestorsOf(id)]));
    for (const [systemId, mentions] of found) {
      if (implied.has(systemId)) continue;
      add({
        itemType: 'file',
        itemId: fileId,
        systemId,
        role: 'touches',
        source: 'doc-mention',
        confidence: DOC_MENTION_CONFIDENCE,
        evidence: `mentions ${byId.get(systemId)?.key ?? 'it'} ${String(mentions)}×`,
      });
    }
  }

  // Layer 4b: a system's own docs claim the files they name.
  const claims = docClaims({
    files: input.files,
    docText: input.docText,
    definitions: input.definitions ?? new Map(),
    home,
    meaningful,
  });
  for (const claimed of claims)
    add({
      itemType: 'file',
      itemId: claimed.fileId,
      systemId: claimed.systemId,
      role: 'touches',
      source: 'doc-mention',
      confidence: DOC_CLAIM_CONFIDENCE,
      evidence: claimed.evidence,
    });

  // Layer 5: co-change.
  const idOf = new Map(input.files.map((file) => [file.path, file.id]));
  const changed = new Map<string, number>();
  const together = new Map<string, number>();
  for (const commit of input.commits) {
    yield;
    const ids = commit.map((path) => idOf.get(path)).filter((id): id is string => id !== undefined);
    const systemsIn = new Set(ids.map((id) => home.get(id)).filter((id): id is string => id !== undefined));
    for (const id of ids) {
      changed.set(id, (changed.get(id) ?? 0) + 1);
      const own = home.get(id) ?? null;
      for (const system of systemsIn) {
        if (!meaningful(own, system)) continue;
        const key = `${id}|${system}`;
        together.set(key, (together.get(key) ?? 0) + 1);
      }
    }
  }
  for (const [key, count] of together) {
    if (count < CO_CHANGE_COMMITS) continue;
    const [fileId = '', systemId = ''] = key.split('|');
    const total = changed.get(fileId) ?? count;
    add({
      itemType: 'file',
      itemId: fileId,
      systemId,
      role: 'touches',
      source: 'co-change',
      confidence: Math.round((0.3 + (count / total) * 0.4) * 100) / 100,
      evidence: `changed with ${byId.get(systemId)?.key ?? 'it'} in ${String(count)} of ${String(total)} commits`,
    });
  }

  return capTouches([...out.values()], new Set(claims.map((claimed) => `${claimed.fileId}|${claimed.systemId}`)));
}

/**
 * Keeps a file in at most MAX_SCOPED_TOUCHES other systems' scopes: its strongest touches stay, the rest go under.
 * A system whose own doc claims the file ranks first (`claimed`, `file|system`): a module's doc naming a hub service
 * (`vaultScope.ts`, imported by every module) says it is part of that module, which a dozen import edges do not.
 */
function capTouches(assignments: readonly Assignment[], claimed: ReadonlySet<string>): Assignment[] {
  const strongest = new Map<string, Map<string, number>>();
  for (const a of assignments) {
    if (a.itemType !== 'file' || a.role !== 'touches' || a.confidence <= UNDER_SCOPE) continue;
    const bySystem = strongest.get(a.itemId) ?? new Map<string, number>();
    bySystem.set(a.systemId, Math.max(bySystem.get(a.systemId) ?? 0, a.confidence));
    strongest.set(a.itemId, bySystem);
  }
  const under = new Map<string, number>();
  for (const [fileId, bySystem] of strongest) {
    if (bySystem.size <= MAX_SCOPED_TOUCHES) continue;
    const first = (systemId: string) => (claimed.has(`${fileId}|${systemId}`) ? 1 : 0);
    const ranked = [...bySystem].sort((a, b) => first(b[0]) - first(a[0]) || b[1] - a[1] || a[0].localeCompare(b[0]));
    for (const [systemId] of ranked.slice(MAX_SCOPED_TOUCHES)) under.set(`${fileId}|${systemId}`, bySystem.size);
  }
  if (under.size === 0) return [...assignments];
  return assignments.map((a) => {
    const total = a.itemType === 'file' && a.role === 'touches' ? under.get(`${a.itemId}|${a.systemId}`) : undefined;
    return total === undefined || a.confidence <= UNDER_SCOPE
      ? a
      : {
          ...a,
          confidence: UNDER_SCOPE,
          evidence: `${a.evidence ?? ''} (one of ${String(total)} systems it touches: kept out of the scope)`.trim(),
        };
  });
}
