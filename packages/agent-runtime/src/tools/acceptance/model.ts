/**
 * The acceptance list's file (round two, HORIZON, A5.46; docs/architecture/long-horizon.md): `.cuck/acceptance.json`
 * in the repository, the list of things that must be true when the work is done, each with how it is checked. Pure:
 * parsing, the criteria an approval covers, and the one change the agent may make (`passes`, by a run of `verify`).
 *
 *   {
 *     "version": 1,
 *     "init": "pnpm install --frozen-lockfile",     optional: run once at a session's start
 *     "smoke": "pnpm typecheck",                    optional: the session's smoke check (red is the first task)
 *     "items": [
 *       { "id": "A1", "title": "the board shows each lane", "verify": { "command": "pnpm vitest run board" },
 *         "passes": false, "evidence": [] }
 *     ]
 *   }
 *
 * Every item starts failing. `passes` is flipped only by `mark_passing`, which RUNS the item's `verify` and appends
 * the command and its output as evidence (never typed in). Criteria (an item's id, title and verify) change only
 * through a person's card (`propose_acceptance_change`). `.cuck/spec.md` beside it is the frozen spec: goals,
 * non-goals, constraints and done-when.
 */

export const ACCEPTANCE_FILE = '.cuck/acceptance.json';
export const SPEC_FILE = '.cuck/spec.md';
export const MAX_ACCEPTANCE_ITEMS = 200;
/** Evidence kept per item in the file (the newest; the server keeps every run). */
export const MAX_FILE_EVIDENCE = 5;
/** The output tail one evidence entry keeps in the file. */
export const MAX_EVIDENCE_OUTPUT = 1_200;

/** How an item is checked: a shell command (exit 0 passes) or a named check of the definition of done. */
export type AcceptanceVerify = { readonly command: string } | { readonly check: string };

export interface AcceptanceEvidence {
  readonly command: string;
  /** Null: it did not finish (a timeout). */
  readonly exitCode: number | null;
  readonly passed: boolean;
  /** The end of its output. */
  readonly output: string;
  readonly at: string;
}

export interface AcceptanceItem {
  readonly id: string;
  readonly title: string;
  readonly verify: AcceptanceVerify;
  readonly passes: boolean;
  readonly evidence: readonly AcceptanceEvidence[];
}

export interface AcceptanceFile {
  readonly version: 1;
  readonly init: string | null;
  readonly smoke: string | null;
  readonly items: readonly AcceptanceItem[];
}

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max ? value.trim() : null;

export function parseVerify(value: unknown): Parsed<AcceptanceVerify> {
  if (!isRecord(value)) return { ok: false, error: 'verify must be {"command": …} or {"check": …}' };
  const command = text(value['command'], 2_000);
  const check = text(value['check'], 100);
  if (command !== null && check === null) return { ok: true, value: { command } };
  if (check !== null && command === null) return { ok: true, value: { check } };
  return { ok: false, error: 'verify must name exactly one of "command" or "check"' };
}

function parseEvidence(value: unknown): readonly AcceptanceEvidence[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): AcceptanceEvidence[] => {
    if (!isRecord(entry) || typeof entry['command'] !== 'string') return [];
    const exit = entry['exitCode'];
    return [
      {
        command: entry['command'],
        exitCode: typeof exit === 'number' && Number.isInteger(exit) ? exit : null,
        passed: entry['passed'] === true,
        output: typeof entry['output'] === 'string' ? entry['output'] : '',
        at: typeof entry['at'] === 'string' ? entry['at'] : '',
      },
    ];
  });
}

/** One item (`passes` defaults to false; evidence that is not well formed is dropped, never trusted). */
export function parseItem(value: unknown, where: string): Parsed<AcceptanceItem> {
  if (!isRecord(value)) return { ok: false, error: `${where}: an item must be an object` };
  const id = typeof value['id'] === 'string' && ID.test(value['id']) ? value['id'] : null;
  if (id === null) return { ok: false, error: `${where}: id must be 1 to 64 letters, digits, ".", "_" or "-"` };
  const title = text(value['title'], 500);
  if (title === null) return { ok: false, error: `${where} (${id}): title must be 1 to 500 characters` };
  const verify = parseVerify(value['verify']);
  if (!verify.ok) return { ok: false, error: `${where} (${id}): ${verify.error}` };
  return {
    ok: true,
    value: {
      id,
      title,
      verify: verify.value,
      passes: value['passes'] === true,
      evidence: parseEvidence(value['evidence']),
    },
  };
}

/** The file's text as an acceptance list, or why it is not one. */
export function parseAcceptance(raw: string): Parsed<AcceptanceFile> {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    return { ok: false, error: `not JSON: ${error instanceof Error ? error.message : 'unreadable'}` };
  }
  if (!isRecord(json)) return { ok: false, error: 'the file must hold one object' };
  if (json['version'] !== undefined && json['version'] !== 1) return { ok: false, error: 'version must be 1' };
  const items = json['items'];
  if (!Array.isArray(items)) return { ok: false, error: '"items" must be a list' };
  if (items.length > MAX_ACCEPTANCE_ITEMS) return { ok: false, error: `at most ${String(MAX_ACCEPTANCE_ITEMS)} items` };
  const parsed: AcceptanceItem[] = [];
  const ids = new Set<string>();
  for (const [index, item] of items.entries()) {
    const one = parseItem(item, `item ${String(index + 1)}`);
    if (!one.ok) return one;
    if (ids.has(one.value.id)) return { ok: false, error: `the id ${one.value.id} is used twice` };
    ids.add(one.value.id);
    parsed.push(one.value);
  }
  return {
    ok: true,
    value: {
      version: 1,
      init: text(json['init'], 2_000),
      smoke: text(json['smoke'], 2_000),
      items: parsed,
    },
  };
}

/** The file as written back: stable key order, two-space indent, a final newline. */
export function serializeAcceptance(file: AcceptanceFile): string {
  const out = {
    version: 1,
    ...(file.init === null ? {} : { init: file.init }),
    ...(file.smoke === null ? {} : { smoke: file.smoke }),
    items: file.items.map((item) => ({
      id: item.id,
      title: item.title,
      verify: item.verify,
      passes: item.passes,
      evidence: item.evidence,
    })),
  };
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** What a person's approval covers: an item's id, title and verify (never `passes` or its evidence). */
export function criteriaKey(item: Pick<AcceptanceItem, 'id' | 'title' | 'verify'>): string {
  const verify = 'command' in item.verify ? { command: item.verify.command } : { check: item.verify.check };
  return JSON.stringify({ id: item.id, title: item.title, verify });
}

export const verifyLine = (verify: AcceptanceVerify): string =>
  'command' in verify ? verify.command : `the definition of done's check "${verify.check}"`;

/** The output's tail, at most `max` characters, cut at a line where it can. */
export function outputTail(output: string, max: number = MAX_EVIDENCE_OUTPUT): string {
  const trimmed = output.replace(/\s+$/, '');
  if (trimmed.length <= max) return trimmed;
  const tail = trimmed.slice(-max);
  const cut = tail.indexOf('\n');
  return `…${cut === -1 || cut > max / 2 ? tail : tail.slice(cut + 1)}`;
}

/**
 * The one change a run makes: the item's newest evidence appended (the file keeps the last few), and `passes` set
 * to what the run showed (a failing run of a passing item sets it back to failing: the list never lies).
 */
export function withRun(file: AcceptanceFile, itemId: string, evidence: AcceptanceEvidence): AcceptanceFile {
  return {
    ...file,
    items: file.items.map((item) =>
      item.id !== itemId
        ? item
        : {
            ...item,
            passes: evidence.passed,
            evidence: [...item.evidence, { ...evidence, output: outputTail(evidence.output) }].slice(
              -MAX_FILE_EVIDENCE,
            ),
          },
    ),
  };
}

/** A change to the criteria, as the agent proposes it and a person approves it. */
export interface AcceptanceChange {
  /** New items (each starts failing, with no evidence). */
  readonly add: readonly Pick<AcceptanceItem, 'id' | 'title' | 'verify'>[];
  /** Items whose title or verify change (by id; each starts failing again). */
  readonly change: readonly Pick<AcceptanceItem, 'id' | 'title' | 'verify'>[];
  readonly remove: readonly string[];
  /** A new init command (null: none); absent: unchanged. The session's start runs the APPROVED one. */
  readonly init?: string | null;
  /** A new smoke command (null: none); absent: unchanged. */
  readonly smoke?: string | null;
}

/** An optional command of a change: absent, null (removed) or a command. */
function commandOf(value: unknown, key: string): Parsed<string | null | undefined> {
  if (value === undefined) return { ok: true, value: undefined };
  if (value === null || value === '') return { ok: true, value: null };
  const command = text(value, 2_000);
  return command === null
    ? { ok: false, error: `"${key}" must be a command of at most 2000 characters` }
    : { ok: true, value: command };
}

export function parseChange(value: unknown): Parsed<AcceptanceChange> {
  if (!isRecord(value)) return { ok: false, error: 'a change must be an object' };
  const list = (key: 'add' | 'change'): Parsed<Pick<AcceptanceItem, 'id' | 'title' | 'verify'>[]> => {
    const raw = value[key];
    if (raw === undefined) return { ok: true, value: [] };
    if (!Array.isArray(raw)) return { ok: false, error: `"${key}" must be a list` };
    const out: Pick<AcceptanceItem, 'id' | 'title' | 'verify'>[] = [];
    for (const [index, entry] of raw.entries()) {
      const item = parseItem(entry, `${key} ${String(index + 1)}`);
      if (!item.ok) return item;
      out.push({ id: item.value.id, title: item.value.title, verify: item.value.verify });
    }
    return { ok: true, value: out };
  };
  const add = list('add');
  if (!add.ok) return add;
  const change = list('change');
  if (!change.ok) return change;
  const removeRaw = value['remove'];
  const remove =
    removeRaw === undefined
      ? []
      : Array.isArray(removeRaw) && removeRaw.every((id) => typeof id === 'string' && ID.test(id))
        ? (removeRaw as string[])
        : null;
  if (remove === null) return { ok: false, error: '"remove" must be a list of item ids' };
  const init = commandOf(value['init'], 'init');
  if (!init.ok) return init;
  const smoke = commandOf(value['smoke'], 'smoke');
  if (!smoke.ok) return smoke;
  if (
    add.value.length + change.value.length + remove.length === 0 &&
    init.value === undefined &&
    smoke.value === undefined
  )
    return { ok: false, error: 'the change is empty' };
  return {
    ok: true,
    value: {
      add: add.value,
      change: change.value,
      remove,
      ...(init.value === undefined ? {} : { init: init.value }),
      ...(smoke.value === undefined ? {} : { smoke: smoke.value }),
    },
  };
}

/**
 * The list with an approved change applied (null: it no longer applies, with why). `gone` names approved items no
 * longer in the file (`missing`): removing one is allowed, and only clears its approval.
 */
export function applyChange(
  file: AcceptanceFile,
  change: AcceptanceChange,
  gone: ReadonlySet<string> = new Set(),
): Parsed<AcceptanceFile> {
  const ids = new Set(file.items.map((item) => item.id));
  for (const item of change.add) if (ids.has(item.id)) return { ok: false, error: `${item.id} is already in the list` };
  for (const item of change.change) if (!ids.has(item.id)) return { ok: false, error: `${item.id} is not in the list` };
  for (const id of change.remove)
    if (!ids.has(id) && !gone.has(id)) return { ok: false, error: `${id} is not in the list` };
  const changed = new Map(change.change.map((item) => [item.id, item]));
  const removed = new Set(change.remove);
  const items = [
    ...file.items
      .filter((item) => !removed.has(item.id))
      .map((item): AcceptanceItem => {
        const next = changed.get(item.id);
        return next === undefined ? item : { ...next, passes: false, evidence: [] };
      }),
    ...change.add.map((item): AcceptanceItem => ({ ...item, passes: false, evidence: [] })),
  ];
  if (items.length > MAX_ACCEPTANCE_ITEMS) return { ok: false, error: `at most ${String(MAX_ACCEPTANCE_ITEMS)} items` };
  return {
    ok: true,
    value: {
      ...file,
      items,
      ...(change.init === undefined ? {} : { init: change.init }),
      ...(change.smoke === undefined ? {} : { smoke: change.smoke }),
    },
  };
}

/** An empty list (a person's first approved change into a project with no file yet). */
export const EMPTY_ACCEPTANCE: AcceptanceFile = { version: 1, init: null, smoke: null, items: [] };
