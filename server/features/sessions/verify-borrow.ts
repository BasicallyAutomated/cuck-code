/**
 * verify-borrow (A2.10): a chat session borrows a sandbox through the REAL runner and hands it to a project.
 * The stack of ../code/real-stack.ts (a throwaway database, the server, a runner on this machine's Docker socket with
 * the coding image); a chat-profile runtime whose `sandbox` folder is the server's lender (./borrow.ts); a scripted
 * model. Checks, each printed PASS/FAIL:
 *
 *  1. A chat turn that needs no sandbox starts none (no row, no container).
 *  2. A turn that runs a command STARTS a sandbox through the runner (a container labelled with the scratch folder),
 *     the command ran in it (its output), and the person was asked first (Ask mode).
 *  3. A second turn reuses it (same sandbox id, the file the first command wrote is still there).
 *  4. Handing it over makes the person's project, and the code module reads the chat's file from it over HTTP.
 *  5. Declined: a person who says no to the hand-over gets no project (the tool answers refused).
 *  6. MUTANT: a lender that hands over under a NEW id (not the borrowed folder) is caught (the file is missing).
 *
 *   node server/features/sessions/verify-borrow.ts     (or scripts/verify/borrow.ts)
 *
 * Needs Docker and the cc-sandbox-node:24 image (docker build -t cc-sandbox-node:24 server/features/code/sandbox).
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRuntime, type AgentSession, type ModelEvent, type Turn } from '@cuckcode/agent-runtime';
import { borrowedSandboxToolSet, CHAT_PROFILE, type SandboxLender } from '@cuckcode/agent-runtime/profiles';
import { done, fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { sql } from 'kysely';
import { startCodeStack } from '../code/real-stack.ts';
import { sandboxLender } from './borrow.ts';

const results: { readonly name: string; readonly ok: boolean; readonly detail: string }[] = [];
function check(name: string, ok: boolean, detail: string): void {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : ` — ${detail}`}\n`);
}

const call = (id: string, name: string, input: unknown): ModelEvent => ({ type: 'tool_use', id, name, input });
const say = (text: string): readonly ModelEvent[] => [{ type: 'text.delta', text }, done('end_turn')];

function containersFor(scratchId: string): string[] {
  const out = execFileSync('docker', ['ps', '-q', '--filter', `label=cc.project=${scratchId}`], { encoding: 'utf8' });
  return out.split('\n').filter((line) => line !== '');
}

function outcomeOf(turn: Turn, tool: string): { ok: boolean; value: unknown } {
  const step = turn.steps.find((candidate) => candidate.kind === 'tool' && candidate.call.name === tool);
  if (step?.kind !== 'tool') return { ok: false, value: 'no such step' };
  return step.outcome.ok ? { ok: true, value: step.outcome.value } : { ok: false, value: step.outcome };
}

const stack = await startCodeStack({});
try {
  const services = stack.server.built.services;
  const principal = await stack.principal();
  const token = stack.token;
  const readFile = async (projectId: string, path: string): Promise<{ status: number; content: string | null }> => {
    const response = await fetch(`${stack.url}/v1/code/projects/${projectId}/file?path=${encodeURIComponent(path)}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (response.status !== 200) return { status: response.status, content: null };
    return { status: 200, content: ((await response.json()) as { content: string }).content };
  };

  /** A chat runtime over the lender, its model scripted; `answers` decide each prompt to the person, in order. */
  const chat = (lender: SandboxLender, replies: Parameters<typeof scriptedModel>[0], answers: ('allow' | 'deny')[]) => {
    const asked: string[] = [];
    const runtime = createRuntime(fakePorts({ model: scriptedModel(replies), newId: randomUUID }), CHAT_PROFILE, {
      jsonSchemaOf: () => ({ type: 'object' }),
      extraToolSets: [borrowedSandboxToolSet(lender)],
    });
    const io = {
      emit: () => undefined,
      askPerson: (request: { readonly tool: string }) => {
        asked.push(request.tool);
        return Promise.resolve(answers.shift() === 'deny' ? ('deny' as const) : ('allow_once' as const));
      },
    };
    return { runtime, io, asked };
  };
  const newSession = (runtime: ReturnType<typeof chat>['runtime']): Promise<AgentSession> =>
    runtime.createSession({
      projectId: randomUUID(),
      title: 'chat',
      mode: 'ask',
      ceiling: { max: 'ask', reason: 'keys' },
    });
  const signal = new AbortController().signal;
  const lender = sandboxLender(services, principal);

  // 1. No sandbox until a request needs one.
  {
    const c = chat(lender, [say('2 + 2 is 4.')], []);
    const session = await newSession(c.runtime);
    const turn = await c.runtime.runTurn(session.id, 'what is 2 + 2?', c.io, signal);
    check(
      'a chat turn that needs no sandbox starts none',
      turn.status === 'done' && (await lender.current(session)) === null && c.asked.length === 0,
      `turn ${turn.status}, sandbox ${JSON.stringify(await lender.current(session))}`,
    );
  }

  // 2-4. Borrow, reuse, hand over.
  const c = chat(
    lender,
    [
      [
        call('c1', 'run_in_sandbox', { command: 'echo borrowed-by-chat > note.txt && node --version' }),
        done('tool_use'),
      ],
      say('Done: node is installed and note.txt is written.'),
      [call('c2', 'run_in_sandbox', { command: 'cat note.txt' }), done('tool_use')],
      say('It still says borrowed-by-chat.'),
      [call('c3', 'hand_sandbox_to_project', { name: 'from-chat' }), done('tool_use')],
      say('It is now the project from-chat.'),
    ],
    ['allow', 'allow', 'allow'],
  );
  const session = await newSession(c.runtime);
  const first = await c.runtime.runTurn(session.id, 'make a note and tell me the node version', c.io, signal);
  const ran = outcomeOf(first, 'run_in_sandbox');
  const ranValue = ran.value as { stdout?: string; exitCode?: number; startedSandbox?: boolean; sandboxId?: string };
  const borrowed = await lender.current(session);
  const { rows: scratch } = await sql<{ scratch_id: string }>`
    select scratch_id from agent_borrowed_sandboxes where session_id = ${session.id}`.execute(services.db);
  const scratchId = scratch[0]?.scratch_id ?? '';
  check(
    'a turn that runs a command starts a sandbox through the runner, after asking the person',
    ran.ok &&
      ranValue.startedSandbox === true &&
      ranValue.exitCode === 0 &&
      /^v\d+\./.test(ranValue.stdout ?? '') &&
      borrowed !== null &&
      containersFor(scratchId).length === 1 &&
      c.asked.join(',') === 'run_in_sandbox',
    `exit ${String(ranValue.exitCode)}, stdout ${JSON.stringify(ranValue.stdout)}, container(s) ${String(
      containersFor(scratchId).length,
    )}, asked [${c.asked.join(',')}]`,
  );
  const second = await c.runtime.runTurn(session.id, 'is the note still there?', c.io, signal);
  const again = outcomeOf(second, 'run_in_sandbox').value as {
    stdout?: string;
    startedSandbox?: boolean;
    sandboxId?: string;
  };
  check(
    'a later turn reuses the same sandbox and its files',
    again.startedSandbox === false && again.sandboxId === ranValue.sandboxId && again.stdout === 'borrowed-by-chat\n',
    `sandbox ${String(again.sandboxId)} (was ${String(ranValue.sandboxId)}), stdout ${JSON.stringify(again.stdout)}`,
  );
  const third = await c.runtime.runTurn(session.id, 'make this a real project called from-chat', c.io, signal);
  const handed = outcomeOf(third, 'hand_sandbox_to_project');
  const projectId = (handed.value as { projectId?: string }).projectId ?? '';
  const file = handed.ok ? await readFile(projectId, 'note.txt') : { status: 0, content: null };
  check(
    'handing it over makes the project, and the code module reads the chat file from it',
    handed.ok && projectId === scratchId && file.content === 'borrowed-by-chat\n',
    `project ${projectId}, GET file ${String(file.status)} ${JSON.stringify(file.content)}`,
  );

  // 5. Declined hand-over: no project.
  {
    const d = chat(
      lender,
      [
        [call('d1', 'run_in_sandbox', { command: 'true' }), done('tool_use')],
        [call('d2', 'hand_sandbox_to_project', { name: 'not-wanted' }), done('tool_use')],
        say('Fine, it stays a temporary sandbox.'),
      ],
      ['allow', 'deny'],
    );
    const declined = await newSession(d.runtime);
    const turn = await d.runtime.runTurn(declined.id, 'run true, then make it a project', d.io, signal);
    const step = turn.steps.find((s) => s.kind === 'tool' && s.call.name === 'hand_sandbox_to_project');
    const after = await lender.current(declined);
    check(
      'a declined hand-over makes no project',
      step?.kind === 'tool' && step.decision === 'refused' && after !== null && after.projectId === null,
      `decision ${step?.kind === 'tool' ? step.decision : 'none'}, projectId ${String(after?.projectId)}`,
    );
  }

  // 6. MUTANT: hand over under a new id; the check above must catch it (the chat's file is not in that project).
  {
    const mutant: SandboxLender = {
      ...lender,
      async handOver(_target, name) {
        const created = await fetch(`${stack.url}/v1/code/projects`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ name, scope: 'personal', source: { kind: 'empty' } }),
        });
        return { projectId: ((await created.json()) as { id: string }).id, name };
      },
    };
    const m = chat(
      mutant,
      [
        [call('m1', 'run_in_sandbox', { command: 'echo mutant > note.txt' }), done('tool_use')],
        [call('m2', 'hand_sandbox_to_project', { name: 'mutant-handover' }), done('tool_use')],
        say('done'),
      ],
      ['allow', 'allow'],
    );
    const mutantSession = await newSession(m.runtime);
    const turn = await m.runtime.runTurn(mutantSession.id, 'note, then project', m.io, signal);
    const out = outcomeOf(turn, 'hand_sandbox_to_project');
    const id = (out.value as { projectId?: string }).projectId ?? '';
    const read = await readFile(id, 'note.txt');
    check(
      'MUTANT caught: a hand-over under a new id loses the chat file',
      out.ok && read.content !== 'mutant\n',
      `GET file ${String(read.status)} ${JSON.stringify(read.content)}`,
    );
  }
} finally {
  await stack.stop();
}

const failed = results.filter((result) => !result.ok);
process.stdout.write(`\nverify-borrow: ${String(results.length - failed.length)}/${String(results.length)} passed\n`);
process.exit(failed.length === 0 ? 0 : 1);
