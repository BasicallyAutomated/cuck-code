/**
 * A polling loop is told to wait, not to "do the step" (backlog blind-poll-sleeps, text-only-no-tool-loop): the loop
 * breaker's note for a repeated sleep command or a repeated read of the same process names wait_for_process. The shell
 * tools say the same up front.
 */
import { describe, expect, it } from 'vitest';
import { toolset } from '../tools/shell/index.ts';
import {
  DEFAULT_LOOP_BREAKER,
  loopBreaker,
  WAIT_LOOP_ACTION,
  WORK_LOOP_ACTION,
  type RoundCall,
} from './loop-breaker.ts';

const call = (name: string, input: unknown): RoundCall => ({
  name,
  input,
  error: null,
  progress: false,
  readOnly: false,
});
const round = (calls: readonly RoundCall[]) => ({
  mode: 'acceptEdits' as const,
  chosen: null,
  thinkingChars: 0,
  calls,
  canForce: () => false,
});

function noteAfterThree(repeated: RoundCall): string | null {
  const breaker = loopBreaker(DEFAULT_LOOP_BREAKER);
  let note: string | null = null;
  for (let i = 0; i < DEFAULT_LOOP_BREAKER.sameInput; i += 1) note = breaker.afterRound(round([repeated])).modelNote;
  return note;
}

describe('a polling loop is pointed at wait_for_process', () => {
  it('a repeated sleep command', () => {
    const note = noteAfterThree(call('run_command', { command: 'sleep 30 && tail -n 20 build.log' }));
    expect(note).toContain(WAIT_LOOP_ACTION);
  });

  it('a repeated read of the same process', () => {
    const note = noteAfterThree(call('read_process_output', { process_id: 'proc-1', offset: 120 }));
    expect(note).toContain('wait_for_process');
  });

  it('any other repeat still gets the usual next action', () => {
    const note = noteAfterThree(call('run_command', { command: 'npm test' }));
    expect(note).toContain(WORK_LOOP_ACTION);
    expect(note).not.toContain('wait_for_process');
  });

  it('the shell tools tell the agent to wait with wait_for_process, not to sleep-poll', () => {
    const tools = toolset.create({} as never);
    const described = (name: string) => tools.find((tool) => tool.name === name)?.description ?? '';
    expect(described('run_command')).toMatch(/wait_for_process[^.]*never sleep/);
    expect(described('read_process_output')).toContain('wait_for_process');
  });
});
