/**
 * Provenance in git (DESIGN § Harness ideas 7; A2.30): every commit the agent makes carries trailers naming the
 * session, the model, the reviewer's verdict and the lane, with the person as co-author. Blame reads them back to
 * open the transcript that wrote a line.
 *
 * The service writes the trailers in ONE fixed order (`PROVENANCE_KEYS`, then any other `Cuck-*` key in name order,
 * then `Co-authored-by`), so two commits with the same provenance end the same way; values are one line each.
 */

export const PROVENANCE_KEYS = ['Cuck-Session', 'Cuck-Model', 'Cuck-Reviewer', 'Cuck-Lane'] as const;
export type ProvenanceKey = (typeof PROVENANCE_KEYS)[number];

export interface Person {
  readonly name: string;
  readonly email: string;
}

/** What blame learns from a commit's trailers. */
export interface Provenance {
  readonly sessionId: string | null;
  readonly model: string | null;
  readonly reviewer: string | null;
  readonly laneId: string | null;
  readonly coAuthors: readonly Person[];
}

const KEY = /^[A-Za-z][A-Za-z0-9-]{0,63}$/;

function oneLine(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

/** A person as git writes them, with anything that would break the line taken out. */
function personLine(person: Person): string {
  const name = oneLine(person.name).replace(/[<>]/g, '');
  const email = oneLine(person.email).replace(/[<>\s]/g, '');
  return `${name} <${email}>`;
}

/**
 * `message` with the trailers appended as git's last paragraph. Unknown keys must look like a trailer key; a value
 * is one line; an empty value is left out.
 */
export function withTrailers(
  message: string,
  trailers: Readonly<Record<string, string>>,
  coAuthors: readonly Person[],
): string {
  for (const key of Object.keys(trailers)) {
    if (!KEY.test(key)) throw new Error(`not a trailer key: ${key}`);
  }
  const known = PROVENANCE_KEYS.filter((key) => trailers[key] !== undefined && oneLine(trailers[key]) !== '');
  const others = Object.keys(trailers)
    .filter((key) => !(PROVENANCE_KEYS as readonly string[]).includes(key) && oneLine(trailers[key] ?? '') !== '')
    .sort();
  const lines = [
    ...[...known, ...others].map((key) => `${key}: ${oneLine(trailers[key] ?? '')}`),
    ...coAuthors.map((person) => `Co-authored-by: ${personLine(person)}`),
  ];
  const body = message.replace(/\s+$/, '');
  return lines.length === 0 ? `${body}\n` : `${body}\n\n${lines.join('\n')}\n`;
}

/** The trailers of a commit message's last paragraph (each key's values, in order). */
export function parseTrailers(message: string): ReadonlyMap<string, readonly string[]> {
  const paragraphs = message.replace(/\s+$/, '').split(/\n\s*\n/);
  const last = paragraphs.length > 1 ? (paragraphs.at(-1) ?? '') : '';
  const found = new Map<string, string[]>();
  for (const line of last.split('\n')) {
    const match = /^([A-Za-z][A-Za-z0-9-]{0,63}):\s*(.*)$/.exec(line);
    if (!match) return new Map();
    const key = match[1] ?? '';
    found.set(key, [...(found.get(key) ?? []), (match[2] ?? '').trim()]);
  }
  return found;
}

export function provenanceOf(message: string): Provenance {
  const trailers = parseTrailers(message);
  const first = (key: string): string | null => trailers.get(key)?.[0] ?? null;
  const coAuthors = (trailers.get('Co-authored-by') ?? []).flatMap((line) => {
    const match = /^(.*?)\s*<([^>]*)>$/.exec(line);
    return match ? [{ name: match[1] ?? '', email: match[2] ?? '' }] : [];
  });
  return {
    sessionId: first('Cuck-Session'),
    model: first('Cuck-Model'),
    reviewer: first('Cuck-Reviewer'),
    laneId: first('Cuck-Lane'),
    coAuthors,
  };
}

/** A Conventional Commit header: `type(scope)!: subject`. */
export const CONVENTIONAL_HEADER =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([A-Za-z0-9._/-]+\))?!?: \S.{0,199}$/;
