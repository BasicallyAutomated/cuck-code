/**
 * What a line waits on (A2b.18), read from the plan's own words: an indented `blocked on …` clause, sorted into a
 * person's decision, a batched question, a machine, another lane (or ledger line) or a gate. The words are the
 * plan's; the sorting is a keyword reading, and an unknown clause is `other`, shown as written, never guessed at.
 * Pure: the state of the thing named (a machine online, a line done) is `./board.ts`'s to add from live data.
 */
import type { ProgressBlockKind } from '../../../src/api/contract/index.ts';
import { idsIn, type LedgerLine } from './ledger.ts';

export interface RawBlocker {
  readonly kind: ProgressBlockKind;
  readonly text: string;
  /** A question id, a ledger line id or a lane name the clause names. */
  readonly ref: string | null;
}

const CLAUSE = /(?<!\bwas\s)(?<!\bnot\s)\b(?:blocked|waiting|waits|pending)\s+on\s+(.+)$/i;
const OWNER_BLOCKED = /\bowner-blocked\b:?\s*(.*)$/i;
const QUESTION = /\bquestion\s+([A-Za-z0-9_-]+-q\d+)\b/i;
const LANE_NAME = /\b(?:CC-[A-Z]+|cc\d+|CC\d+)\b/;
const PERSON = /\b(owner|person|decision|decide|approval|approve|answer|go-ahead|consent|who |whether)\b/i;
const MACHINE =
  /\b(machine|rig|worker|windows|macos|mac\b|\bvm\b|host|hypervisor|gpu|hardware|device|console login|studio)\b/i;
const GATE = /\b(gate|T[123]\b|CI\b|verify|test run|browser|proof|walk|window|egress proxy|build)\b/i;

const clean = (text: string): string =>
  text
    .replaceAll('`', '')
    .replace(/\s+/g, ' ')
    .replace(/[\s.;,]+$/, '')
    .slice(0, 240);

/** The clause one detail row says it waits on, ended at the first `;` or unmatched `)`, or null. */
function clauseOf(row: string): string | null {
  if (/\bwas\s+(?:blocked|remaining)\b/i.test(row)) return null;
  const owner = OWNER_BLOCKED.exec(row);
  const found = CLAUSE.exec(row);
  const raw = found?.[1] ?? owner?.[1] ?? null;
  if (raw === null || raw.trim() === '') return null;
  let depth = 0;
  let end = raw.length;
  for (let i = 0; i < raw.length; i += 1) {
    const char = raw.charAt(i);
    if (char === '(') depth += 1;
    else if (char === ')') {
      if (depth === 0) {
        end = i;
        break;
      }
      depth -= 1;
    } else if (char === ';' && depth === 0) {
      end = i;
      break;
    }
  }
  const clause = clean(raw.slice(0, end));
  return clause === '' ? null : clause;
}

export function kindOf(clause: string, own: string, known: ReadonlySet<string>): Pick<RawBlocker, 'kind' | 'ref'> {
  const question = QUESTION.exec(clause);
  if (question?.[1] !== undefined) return { kind: 'question', ref: question[1] };
  const ids = idsIn(clause, known).filter((id) => id !== own);
  if (ids[0] !== undefined) return { kind: 'lane', ref: ids[0] };
  const lane = LANE_NAME.exec(clause);
  if (lane !== null) return { kind: 'lane', ref: lane[0].toLowerCase() };
  if (/\b(owner|decision|approval|go-ahead|consent|answer|person)\b/i.test(clause))
    return { kind: 'person', ref: null };
  if (MACHINE.test(clause)) return { kind: 'machine', ref: null };
  if (GATE.test(clause)) return { kind: 'gate', ref: null };
  if (PERSON.test(clause)) return { kind: 'person', ref: null };
  return { kind: 'other', ref: null };
}

/** Question ids a line records as answered (`- answered 2026-11-16: … (question ID)`). */
export function answeredIn(line: LedgerLine): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const row of line.detail) {
    const found = /^\s*-\s*answered\b.*\(question\s+([A-Za-z0-9_-]+)\)\s*$/i.exec(row);
    if (found?.[1] !== undefined) ids.add(found[1]);
  }
  return ids;
}

/** Every distinct clause a line's detail says it waits on, in the order written. */
export function blockersOf(line: LedgerLine, known: ReadonlySet<string>): readonly RawBlocker[] {
  const seen = new Set<string>();
  const out: RawBlocker[] = [];
  for (const row of line.detail) {
    if (/^\s*-\s*answered\b/i.test(row)) continue;
    const clause = clauseOf(row);
    if (clause === null || seen.has(clause)) continue;
    seen.add(clause);
    out.push({ text: clause, ...kindOf(clause, line.id, known) });
  }
  return out;
}
