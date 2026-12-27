/**
 * The owner's own words, taken out of what is published (scripts/private-infra-snapshot.ts). The private tree's
 * comments and docs say why a thing is the way it is by quoting who asked for it, with the day. The day stays; the
 * quotation is a private message, so the public tree does not carry it.
 *
 * Only prose is touched: comments, and Markdown outside its code blocks. A passage (neighbouring comment lines, or a
 * paragraph) that names the owner loses its quotations of MIN_WORDS words or more; shorter ones are labels and terms.
 */
const MIN_WORDS = 4;
const COMMENT = /^\s*(?:\/\/+!?|\/\*+|\*(?!\/)|#(?!!)|--(?=\s)|<!--)/;
const HASH_COMMENTS =
  /\.(?:sh|bash|ya?ml|toml|py|service|timer|conf|env|example|ps1)$|(?:^|\/)(?:Dockerfile[^/]*|\.[^/.]+)$/;
/** `its owner` is whoever a thing belongs to (a switch’s feature, a file’s user), nobody who wrote anything. */
const NAMES_THE_OWNER =
  /(?<!\b(?:its|an|each|every|whose|their) )\bowner(?:'s|’s)?\b|\bthe person (?:asked|said|wrote)\b/i;
const QUOTATION = /"[^"]*"|“[^”]*”/g;
const TALK = /\b(?:i|i'm|im|i’m|my|me|dont|its)\b/i;
/** Written so that this line does not match itself. */
const SWEARING = /\b(?:f[u]ck|sh[i]t|b[i]tch|godd[a]mn|assh[o]le)/i;
/** Stands where a quotation was until the punctuation around it is tidied. */
const GONE = '⟦⟧';

const words = (text: string): number =>
  text
    .replace(/\n\s*(?:\/\/+|\*|#|--)?/g, ' ')
    .split(/\s+/)
    .filter((word) => /[a-z]/i.test(word)).length;

function unquoted(passage: string): string {
  const owner = passage.search(NAMES_THE_OWNER);
  const cut = passage.replace(QUOTATION, (found, at: number) => {
    // Before the owner is named, a quotation is what the passage is about (a button's label), unless it is talk.
    const theirs = owner >= 0 && (at > owner || TALK.test(found));
    if ((!theirs && !SWEARING.test(found)) || words(found) < MIN_WORDS) return found;
    const next = passage.slice(at + found.length).replace(/^\s*(?:(?:\/\/+|\*(?!\/)|#|--)\s*)?/, '');
    return /[.?!…]["”]$/.test(found) && /^[A-Z`]/.test(next) ? `${GONE}.` : GONE;
  });
  if (cut === passage) return passage;
  return cut
    .replace(/⟦⟧(?:[ \t]*(?:…|\.\.\.|,|;|and|then|—|\+)?[ \t]*⟦⟧)+/g, GONE)
    .replace(/[ \t]*[,:;—]?[ \t]*⟦⟧(?=[ \t]*(?:[).,:;]|$))/gm, '')
    .replace(/[:,]?[ \t]*⟦⟧[ \t]*/g, ' ')
    .replace(/[ \t]*\([ \t]*\)/g, '')
    .replace(/[ \t]+$/gm, '');
}

/** The comment at the end of a line of code, or -1. A `//` inside an address or a string is not one. */
function trailingComment(line: string): number {
  const at = line.search(/\s\/\/\s/);
  if (at < 0) return -1;
  const before = line.slice(0, at);
  return ["'", '"', '`'].every((mark) => (before.split(mark).length - 1) % 2 === 0) ? at : -1;
}

/** `text` with each passage of its prose as `rewrite` has it; everything that runs is unchanged. */
function inProse(file: string, text: string, rewrite: (passage: string) => string): string {
  const markdown = file.endsWith('.md');
  if (!markdown && /\.(?:json|jsonl|lock|snap|svg|html|txt)$/.test(file)) return text;
  const hash = HASH_COMMENTS.test(file);
  const out: string[] = [];
  let passage: string[] = [];
  let fenced = false;
  const flush = (): void => {
    if (passage.length > 0) out.push(rewrite(passage.join('\n')));
    passage = [];
  };
  for (const line of text.split('\n')) {
    if (markdown && /^\s*(?:```|~~~)/.test(line)) fenced = !fenced;
    const prose = markdown ? !fenced && line.trim() !== '' : COMMENT.test(line) && (hash || !/^\s*#/.test(line));
    if (prose) {
      passage.push(line);
      if (!markdown && /\*\/\s*$/.test(line)) flush();
      continue;
    }
    flush();
    const at = markdown ? -1 : trailingComment(line);
    out.push(at < 0 ? line : line.slice(0, at) + rewrite(line.slice(at)));
  }
  flush();
  return out.join('\n');
}

/** `text` of `file` without the owner's quotations; everything that runs is unchanged. */
export function withoutOwnerWords(file: string, text: string): string {
  if (!NAMES_THE_OWNER.test(text) && !SWEARING.test(text)) return text;
  return inProse(file, text, unquoted);
}

/** Lines that still quote the owner by date, or swear, in prose or in code: the snapshot refuses them. */
export function ownerWordsLeft(text: string): number[] {
  const dated = /\bowner,? 20\d\d-\d\d-\d\d[^"“\n]{0,24}["“][^"”\n]*/i;
  return text.split('\n').flatMap((line, index) => {
    const found = dated.exec(line)?.[0];
    const quotes = found !== undefined && words(found.replace(/^[^"“]*/, '')) >= MIN_WORDS;
    return quotes || SWEARING.test(line) ? [index + 1] : [];
  });
}

// ── the marks of private records ──

const DAY = String.raw`20\d\d-\d\d-\d\d`;
const HOUR = String.raw`(?:,? \d\d:\d\d(?::\d\d)?(?: C[SD]T)?)?`;
/** The end of a comment's line and the start of its next one. */
const WRAP = String.raw`[ \t]*\n[ \t]*(?:\/\/+|\*(?!\/)|#|--)?[ \t]*`;
const GAP = `(?:${WRAP}|[ \\t]+)`;
const OWNER = String.raw`\b(?:the )?owner(?:['’]s)?,?`;
/** Eight hexadecimal digits with a figure among them, or a whole UUID: how the app names a chat. */
const RECORD_ID = String.raw`(?=[0-9a-f]*\d)[0-9a-f]{8}(?:-[0-9a-f]{4}){0,3}(?:-[0-9a-f]{12})?(?![0-9a-z-])`;
const RECORD = String.raw`\b(session|chat|turn|room|report|issue)`;

const DECIDED = new RegExp(`${OWNER} decision,?(${GAP})(${DAY})${HOUR}`, 'gi');
const ASKED = new RegExp(`${OWNER} (decisions|ask|question|design|report)(${GAP}\\(?${DAY})${HOUR}`, 'gi');
const DATED_WRAPPED = new RegExp(`[ \\t]*(\\(?)${OWNER}(${WRAP})(${DAY})${HOUR}`, 'gi');
const DATED = new RegExp(`${OWNER}[ \\t]+(${DAY})${HOUR}`, 'gi');
const ANCHORED = new RegExp(`(?<=#[a-z0-9-]*-)owner-(${DAY})`, 'g');
const NUMBERED = new RegExp(`${RECORD}(${GAP})\`?${RECORD_ID}\`?([,.;:)]*)`, 'gi');

const capitalLike = (word: string, like: string): string =>
  /^[A-Z]/.test(like) ? word.slice(0, 1).toUpperCase() + word.slice(1) : word;

/** This rule and its tests, whose made-up examples have to keep the marks they are about. */
const OWN_FILES = /^scripts\/owner-words(?:\.test)?\.ts$/;

/**
 * `text` of `file` without what only the private records explain: who decided a thing and at what hour (the day
 * stays), and the ids of chats, turns, rooms, reports and issues. The first goes everywhere alike, so a message and
 * the test that reads it still agree; the ids go from prose only, where nothing compares them. Runs after
 * `withoutOwnerWords`, which needs the owner named to know whose a quotation is.
 */
export function withoutRecordMarks(file: string, text: string): string {
  if (OWN_FILES.test(file)) return text;
  const undated = text
    .replace(DECIDED, (found, gap: string, day: string) => `${capitalLike('decided', found)}${gap}${day}`)
    .replace(ASKED, (found, what: string, rest: string) => `${capitalLike(what.toLowerCase(), found)}${rest}`)
    .replace(DATED_WRAPPED, (_found, open: string, gap: string, day: string) => `${gap}${open}${day}`)
    .replace(DATED, (_found, day: string) => day)
    // A link to a heading that named the owner goes to the heading as it now reads.
    .replace(ANCHORED, '$1');
  return inProse(file, undated, (passage) =>
    passage.replace(NUMBERED, (_found, what: string, gap: string, after: string) => {
      const one = `${capitalLike('one', what)} ${what.toLowerCase()}${after}`;
      return gap.includes('\n') ? `${one}${gap.trimEnd()}` : one;
    }),
  );
}

/** Lines that still say when the owner decided something, or name a private record by its id, in prose or in code. */
export function recordMarksLeft(file: string, text: string): number[] {
  if (OWN_FILES.test(file)) return [];
  const dated = new RegExp(`${OWNER}(?: (?:decisions?|ask|question|design|report),?)? \\(?${DAY}`, 'i');
  const numbered = new RegExp(`${RECORD} \`?${RECORD_ID}`, 'i');
  return text.split('\n').flatMap((line, index) => (dated.test(line) || numbered.test(line) ? [index + 1] : []));
}
