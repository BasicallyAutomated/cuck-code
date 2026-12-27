/** Fixtures and the mutation helper of the A5.7, A5.8 and A5.13 proofs. */
import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  AgentSession,
  Mode,
  SessionDraft,
  SessionStorePort,
  Step,
  StepToolCall,
  ToolEffect,
  Turn,
} from '@cuckcode/agent-runtime';

const SERVER = path.resolve(import.meta.dirname, '../../../server/features');

/**
 * Loads `<feature>/<file>` with ONE source line changed, from a sibling copy that is deleted afterwards. Refuses a
 * mutation that matches nothing, so a mutant can never pass because it did not apply.
 */
export async function loadMutant<T>(feature: string, file: string, from: string, to: string): Promise<T> {
  const original = path.join(SERVER, feature, file);
  const source = readFileSync(original, 'utf8');
  if (!source.includes(from)) throw new Error(`mutation did not apply to ${feature}/${file}: ${from}`);
  const copy = path.join(SERVER, feature, `mutant-${String(Date.now())}-${file}`);
  copyFileSync(original, copy);
  try {
    writeFileSync(copy, source.replace(from, to));
    return (await import(/* @vite-ignore */ pathToFileURL(copy).href)) as T;
  } finally {
    rmSync(copy, { force: true });
  }
}

export const call = (id: string, name: string, input: unknown): StepToolCall => ({ id, name, input });

export function toolStep(index: number, toolCall: StepToolCall, value: unknown): Step {
  return {
    kind: 'tool',
    index,
    call: toolCall,
    outcome: { ok: true, value },
    decision: 'mode',
    durationMs: 5,
  };
}

export function turn(id: string, sessionId: string, steps: readonly Step[]): Turn {
  return { id, sessionId, status: 'done', input: `ask ${id}`, steps, startedAt: 1, endedAt: 2, error: null };
}

/** A failed run: read, edit (a write), run the tests (an execute), then a second turn that edits again. */
export function failedRun(sessionId: string): readonly Turn[] {
  return [
    turn('t1', sessionId, [
      toolStep(1, call('c1', 'read_file', { path: 'a.ts' }), 'const a = 1'),
      toolStep(2, call('c2', 'edit_file', { path: 'a.ts', to: 'const a = 2' }), 'edited'),
      toolStep(3, call('c3', 'run_command', { command: 'pnpm test' }), 'exit 1'),
    ]),
    turn('t2', sessionId, [toolStep(1, call('c4', 'edit_file', { path: 'b.ts', to: 'x' }), 'edited')]),
  ];
}

export const EFFECTS: Readonly<Record<string, ToolEffect>> = { edit_file: 'edit', run_command: 'execute' };
export const effectOf = (tool: string): ToolEffect | null => EFFECTS[tool] ?? null;

export function memoryStore(
  sessions: readonly AgentSession[],
  turns: readonly Turn[],
): SessionStorePort & {
  readonly saved: Turn[];
  readonly created: AgentSession[];
} {
  const saved: Turn[] = [...turns];
  const created: AgentSession[] = [...sessions];
  let n = 0;
  return {
    saved,
    created,
    createSession(draft: SessionDraft) {
      const base = created[0];
      if (base === undefined) return Promise.reject(new Error('no base session'));
      const session: AgentSession = {
        ...base,
        ...draft,
        id: `fork-${String((n += 1))}`,
        status: 'idle',
        createdAt: 3,
        updatedAt: 3,
      };
      created.push(session);
      return Promise.resolve(session);
    },
    getSession: (id) => Promise.resolve(created.find((s) => s.id === id) ?? null),
    updateSession(id, patch) {
      const found = created.find((s) => s.id === id);
      return found === undefined
        ? Promise.reject(new Error(`no session ${id}`))
        : Promise.resolve({ ...found, ...patch });
    },
    listTurns: (id, { limit }) => Promise.resolve(saved.filter((t) => t.sessionId === id).slice(-limit)),
    saveTurn(t) {
      saved.push(t);
      return Promise.resolve();
    },
    listTripwires: () => Promise.resolve([]),
  };
}

export const sessionOf = (id: string, mode: Mode): AgentSession => ({
  id,
  projectId: 'p1',
  profile: 'code',
  mode,
  parentId: null,
  subagent: null,
  title: 'Fix the parser',
  status: 'idle',
  ledger: { kind: 'session', projectId: 'p1', sessionId: id },
  createdAt: 1,
  updatedAt: 1,
});
