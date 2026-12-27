/** A2.14: to-dos persist on the session, a question parks the turn, rules (a denial wins). A2.17: model and effort. */
import { afterEach, describe, expect, it } from 'vitest';
import { done } from '@cuckcode/agent-runtime/testing';
import { createModelChoices } from '@cuckcode/agent-runtime/tools';
import type { EffortRequest } from '@cuckcode/agent-runtime';
import { rig, type Rig } from './harness.ts';

const live: Rig[] = [];
afterEach(async () => {
  await Promise.all(live.splice(0).map((r) => r.cleanup()));
});
const call = (id: string, name: string, input: unknown) => ({ type: 'tool_use' as const, id, name, input });
const todos = [
  { id: 'a', content: 'write the thing', status: 'in_progress' },
  { id: 'b', content: 'test the thing', status: 'pending' },
];

describe('A2.14 to-dos and questions', () => {
  it('to-dos persist on the session: a later turn reads what an earlier one wrote', async () => {
    const r = await rig({
      replies: [
        [call('t1', 'todo_write', { todos }), done('tool_use')],
        [{ type: 'text.delta', text: 'ok' }, done('end_turn')],
        [call('t2', 'todo_read', {}), done('tool_use')],
        [done('end_turn')],
      ],
    });
    live.push(r);
    const s = await r.session();
    await r.runtime.runTurn(s.id, 'plan it', r.io, new AbortController().signal);
    await r.runtime.runTurn(s.id, 'what is left?', r.io, new AbortController().signal);
    const read = r.events.find((e) => e.type === 'step' && e.step.kind === 'tool' && e.step.call.name === 'todo_read');
    expect(read?.type === 'step' && read.step.kind === 'tool' && read.step.outcome).toMatchObject({
      ok: true,
      value: { todos },
    });
  });

  it('refuses two items in progress and duplicate ids', async () => {
    const r = await rig();
    live.push(r);
    const s = await r.session();
    const two = await r.run('todo_write', { todos: todos.map((t) => ({ ...t, status: 'in_progress' })) }, s);
    expect(two).toMatchObject({ ok: false, reason: 'invalid' });
    const dup = await r.run('todo_write', { todos: [todos[0], todos[0]] }, s);
    expect(dup).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('a question parks the turn: the model is not called again and the session is parked', async () => {
    const r = await rig({
      replies: [
        [
          call('q1', 'ask_user', { question: 'Postgres or SQLite?', options: ['Postgres', 'SQLite'] }),
          done('tool_use'),
        ],
      ],
    });
    live.push(r);
    const s = await r.session();
    const turn = await r.runtime.runTurn(s.id, 'pick a store', r.io, new AbortController().signal);
    expect(turn.status).toBe('done');
    expect(r.model.requests).toHaveLength(1);
    expect(r.events.some((e) => e.type === 'part' && e.part.type === 'question')).toBe(true);
    expect((await r.ports.sessions.getSession(s.id))?.status).toBe('parked');
  });
});

describe('A2.14 allow and deny rules', () => {
  const rules = (allow: string[], deny: string[]) => ({ runtime: { rules: { allow, deny } } });

  it('a denial wins over an allow, by tool, group, family and command pattern, before anything is asked', async () => {
    const turn = async (name: string, input: unknown) => {
      const rr = await rig({
        mode: 'ask',
        files: { 'a.txt': 'x\n' },
        replies: [[call('c', name, input), done('tool_use')], [done('end_turn')]],
        ...rules(['files', 'run_command(echo ok*)'], ['edit_file', 'fs.write', 'run_command(rm *)']),
      });
      live.push(rr);
      const ss = await rr.session('ask');
      await rr.runtime.runTurn(ss.id, 'go', rr.io, new AbortController().signal);
      const step = rr.events.find((e) => e.type === 'step' && e.step.kind === 'tool');
      return { step: step?.type === 'step' && step.step.kind === 'tool' ? step.step : null, asked: rr.asked };
    };
    // denied by name even though the `files` group is allowed
    expect((await turn('edit_file', { path: 'a.txt', old_string: 'x', new_string: 'y' })).step).toMatchObject({
      decision: 'refused',
    });
    // denied through a host-tool name rule
    expect((await turn('write_file', { path: 'b.txt', content: 'y\n' })).step).toMatchObject({ decision: 'refused' });
    // denied by command pattern
    expect((await turn('run_command', { command: 'rm -rf build' })).step).toMatchObject({ decision: 'refused' });
    // allowed by group: no prompt (glob is a read anyway), allowed by command pattern: no prompt on the runtime's side
    const allowedCmd = await turn('run_command', { command: 'echo ok done' });
    expect(allowedCmd.asked).toHaveLength(0);
    expect(allowedCmd.step).toMatchObject({ outcome: { ok: true } });
    // a command no rule covers is asked about (in `ask` mode), so the rules above are what spared the others
    expect((await turn('run_command', { command: 'ls' })).asked.length).toBeGreaterThan(0);
  });

  it('an allow does not lift plan mode, and unknown rule names are refused at setup', async () => {
    const r = await rig({
      files: { 'a.txt': 'x\n' },
      replies: [[call('c', 'write_file', { path: 'z.txt', content: 'x\n' }), done('tool_use')], [done('end_turn')]],
      ...rules(['files'], []),
    });
    live.push(r);
    const s = await r.session('plan');
    r.host.permissions.setMode('plan');
    await r.runtime.runTurn(s.id, 'go', r.io, new AbortController().signal);
    const step = r.events.find((e) => e.type === 'step' && e.step.kind === 'tool');
    expect(step?.type === 'step' && step.step.kind === 'tool' && step.step.outcome.ok).toBe(false);
    await expect(rig({ ...rules(['nonsense_tool'], []) })).rejects.toThrow(/unknown tool, group or family/);
  });
});

describe('A2.17 model and effort selection reach the ModelPort', () => {
  it('the model and effort a person picks for a session ride every model request', async () => {
    const choices = createModelChoices();
    const r = await rig({
      replies: [[done('end_turn')], [done('end_turn')]],
      runtime: { modelChoice: choices.forSession },
    });
    live.push(r);
    const s = await r.session();
    await r.runtime.runTurn(s.id, 'first', r.io, new AbortController().signal);
    choices.set(s.id, { modelId: 'claude-opus-5', effort: 'max' });
    await r.runtime.runTurn(s.id, 'second', r.io, new AbortController().signal);
    expect(r.model.requests[0]).toMatchObject({ modelId: null });
    expect(r.model.requests[1] as EffortRequest | undefined).toMatchObject({ modelId: 'claude-opus-5', effort: 'max' });
  });
});
