/**
 * The worker's journal on disk (the interface: packages/tool-host/src/wire/worker-journal.ts). Append-only JSON
 * lines, one per change; a `take` (and a session's `open`, and `lost`) is fsync'd before the call it records runs,
 * so a crash at any point leaves a journal that says what was running. Loading replays the lines (a torn last line
 * recorded nothing durable and is skipped); the file is rewritten compactly (atomic rename) at every start.
 */
import { open, readFile, rename, writeFile, type FileHandle } from 'node:fs/promises';
import type { ResumeEntry, SessionOpenMessage } from '../../../tool-host/src/protocol/worker.ts';
import type { JournalState, WorkerJournal } from '../../../tool-host/src/wire/worker-journal.ts';

type Line =
  | { readonly op: 'take' | 'done' | 'ack'; readonly s: string; readonly id: string }
  | { readonly op: 'lost' }
  | { readonly op: 'open'; readonly session: SessionOpenMessage }
  | { readonly op: 'close'; readonly s: string };

interface State {
  readonly entries: Map<string, ResumeEntry>;
  readonly sessions: Map<string, SessionOpenMessage>;
}

const key = (s: string, id: string): string => `${s}\u0000${id}`;

function apply(state: State, line: Line): void {
  switch (line.op) {
    case 'take':
      state.entries.set(key(line.s, line.id), { s: line.s, id: line.id, state: 'running' });
      return;
    case 'done': {
      const entry = state.entries.get(key(line.s, line.id));
      if (entry?.state === 'running') state.entries.set(key(line.s, line.id), { ...entry, state: 'done' });
      return;
    }
    case 'ack':
      state.entries.delete(key(line.s, line.id));
      return;
    case 'lost':
      for (const [k, entry] of state.entries) state.entries.set(k, { ...entry, state: 'lost' });
      return;
    case 'open':
      state.sessions.set(line.session.s, line.session);
      return;
    case 'close':
      state.sessions.delete(line.s);
      for (const [k, entry] of state.entries) if (entry.s === line.s) state.entries.delete(k);
      return;
  }
}

/** The lines that rebuild `state` exactly. */
function compactLines(state: State): Line[] {
  const lines: Line[] = [...state.sessions.values()].map((session) => ({ op: 'open', session }));
  const lost = [...state.entries.values()].filter((entry) => entry.state === 'lost');
  for (const entry of lost) lines.push({ op: 'take', s: entry.s, id: entry.id });
  if (lost.length > 0) lines.push({ op: 'lost' });
  for (const entry of state.entries.values()) {
    if (entry.state === 'lost') continue;
    lines.push({ op: 'take', s: entry.s, id: entry.id });
    if (entry.state === 'done') lines.push({ op: 'done', s: entry.s, id: entry.id });
  }
  return lines;
}

/** Opens (and compacts) the journal at `file`. */
export async function fileJournal(file: string): Promise<WorkerJournal & { close(): Promise<void> }> {
  const state: State = { entries: new Map(), sessions: new Map() };
  for (const raw of (await readFile(file, 'utf8').catch(() => '')).split('\n')) {
    if (raw.trim() === '') continue;
    try {
      apply(state, JSON.parse(raw) as Line);
    } catch {
      // A torn line from a crash mid-write.
    }
  }
  await writeFile(
    `${file}.tmp`,
    compactLines(state)
      .map((line) => `${JSON.stringify(line)}\n`)
      .join(''),
    {
      mode: 0o600,
    },
  );
  await rename(`${file}.tmp`, file);
  const handle: FileHandle = await open(file, 'a', 0o600);
  let chain: Promise<void> = Promise.resolve();
  const append = (line: Line, durable: boolean): Promise<void> => {
    apply(state, line);
    chain = chain.then(async () => {
      await handle.appendFile(`${JSON.stringify(line)}\n`);
      if (durable) await handle.sync();
    });
    return chain;
  };
  return {
    load: (): Promise<JournalState> =>
      Promise.resolve({ entries: [...state.entries.values()], sessions: [...state.sessions.values()] }),
    take: (s, id) => append({ op: 'take', s, id }, true),
    done: (s, id) => append({ op: 'done', s, id }, false),
    ack: (s, id) => append({ op: 'ack', s, id }, false),
    markLost: () => append({ op: 'lost' }, true),
    openSession: (session) => append({ op: 'open', session }, true),
    closeSession: (s) => append({ op: 'close', s }, false),
    close: async () => {
      await chain;
      await handle.close();
    },
  };
}
