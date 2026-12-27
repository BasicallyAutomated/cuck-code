/**
 * The ledger: the whole scope, one line per deliverable, each with an id, a wave and a named proof. Anything not on it
 * is not owed. A line is `- [ ] **ID** what … (deps: A, B) (paths: src/x.ts)` under a `### <wave>` heading; done is
 * `- [x]`, and its tick names the merge commit. New ideas found while building go under `## Intake`, which only the
 * owner moves onto the ledger. Pure text in, text out.
 */

export interface LedgerLine {
  readonly id: string;
  readonly wave: string;
  readonly done: boolean;
  readonly text: string;
  readonly deps: readonly string[];
  readonly paths: readonly string[];
}

const LINE = /^- \[( |x)\] \*\*([A-Za-z0-9._-]{1,40})\*\*(.*)$/;
const WAVE = /^###\s+(\S+)/;
const list = (match: RegExpMatchArray | null): readonly string[] =>
  match === null
    ? []
    : (match[1] ?? '')
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item !== '');

export function parseLedger(text: string): readonly LedgerLine[] {
  const lines: LedgerLine[] = [];
  let wave = '';
  for (const raw of text.split('\n')) {
    const heading = WAVE.exec(raw);
    if (heading !== null) {
      wave = heading[1] ?? '';
      continue;
    }
    if (raw.startsWith('## ')) wave = '';
    const line = LINE.exec(raw);
    if (line === null) continue;
    const rest = line[3] ?? '';
    lines.push({
      id: line[2] ?? '',
      wave,
      done: line[1] === 'x',
      text: rest.trim(),
      deps: list(/\(deps: ([^)]*)\)/.exec(rest)),
      paths: list(/\(paths: ([^)]*)\)/.exec(rest)),
    });
  }
  return lines;
}

/** Ticks a line, naming its merge commit; a line already ticked is left exactly as it is. */
export function tickLine(text: string, id: string, note: string): { readonly text: string; readonly ticked: boolean } {
  let ticked = false;
  const out = text.split('\n').map((raw) => {
    const line = LINE.exec(raw);
    if (line?.[2] !== id || line[1] === 'x') return raw;
    ticked = true;
    return `- [x] **${id}**${line[3] ?? ''} — ${note}`;
  });
  return { text: out.join('\n'), ticked };
}

/** Adds items under `## Intake` (made when missing); an item already there is not added twice. */
export function addIntake(text: string, items: readonly string[]): { readonly text: string; readonly added: number } {
  const fresh = items.map((item) => item.trim()).filter((item) => item !== '' && !text.includes(item));
  if (fresh.length === 0) return { text, added: 0 };
  const bullets = fresh.map((item) => `- ${item}`);
  const lines = text.replace(/\n+$/, '').split('\n');
  const at = lines.findIndex((line) => /^## Intake\b/.test(line));
  if (at === -1) return { text: `${[...lines, '', '## Intake', '', ...bullets].join('\n')}\n`, added: fresh.length };
  let end = at + 1;
  while (end < lines.length && !(lines[end] ?? '').startsWith('## ')) end += 1;
  while (end > at + 1 && (lines[end - 1] ?? '').trim() === '') end -= 1;
  lines.splice(end, 0, ...bullets);
  return { text: `${lines.join('\n')}\n`, added: fresh.length };
}

/**
 * The sweep: the wave's lines not done, not merged and not sent back, whose dependencies are all done or merged,
 * grouped into lanes of up to `perLane` lines whose declared paths are disjoint. A lane's id is its first line's,
 * lower-cased (stable, so a resumed run finds the same lanes).
 */
export function sweepLines(
  lines: readonly LedgerLine[],
  wave: string,
  merged: ReadonlySet<string>,
  blocked: ReadonlySet<string>,
  perLane: number,
  /** Lines of lanes still at work (carried in flight by the soft round barrier): never swept again. */
  inFlight: ReadonlySet<string> = new Set(),
): {
  readonly lanes: readonly { readonly id: string; readonly lines: readonly string[] }[];
  readonly waiting: readonly string[];
  readonly last: boolean;
} {
  const satisfied = (dep: string): boolean => merged.has(dep) || lines.some((line) => line.id === dep && line.done);
  const open = lines.filter(
    (line) =>
      line.wave === wave && !line.done && !merged.has(line.id) && !blocked.has(line.id) && !inFlight.has(line.id),
  );
  const ready = open.filter((line) => line.deps.every(satisfied));
  const waiting = open.filter((line) => !ready.includes(line)).map((line) => line.id);
  const lanes: { id: string; lines: string[]; paths: Set<string> }[] = [];
  for (const line of ready) {
    const fits = lanes.find(
      (lane) => lane.lines.length < perLane && line.paths.length > 0 && line.paths.every((p) => !lane.paths.has(p)),
    );
    if (fits !== undefined && perLane > 1) {
      fits.lines.push(line.id);
      for (const p of line.paths) fits.paths.add(p);
    } else
      lanes.push({
        id: line.id.toLowerCase().replace(/[^a-z0-9-]/g, ''),
        lines: [line.id],
        paths: new Set(line.paths),
      });
  }
  const waitingOnBlocked = waiting.filter((id) =>
    lines.find((line) => line.id === id)?.deps.some((d) => blocked.has(d)),
  );
  return {
    lanes: lanes.map((lane) => ({ id: lane.id, lines: lane.lines })),
    waiting,
    // The last round: nothing left that a merge this round could release, and nothing still in flight.
    last: waiting.length === waitingOnBlocked.length && inFlight.size === 0,
  };
}
