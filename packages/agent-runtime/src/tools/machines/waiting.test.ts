/**
 * The machine tools say how to wait without sleep-polling (backlog polling-sleep-loop-waste): one call that ends with
 * the job, and start_test_run for a long job across machines, never a sleep or a sleep-and-grep per call.
 */
import { describe, expect, it } from 'vitest';
import { RUN_ON_MACHINE_DESCRIPTION } from './index.ts';
import { SSH_DESCRIPTION } from './ssh-tool.ts';
import { MACHINE_WAIT_ADVICE } from './waiting.ts';

describe('waiting on a machine', () => {
  it('run_on_machine and ssh both say how to wait in one call', () => {
    for (const description of [RUN_ON_MACHINE_DESCRIPTION, SSH_DESCRIPTION]) {
      expect(description).toContain(MACHINE_WAIT_ADVICE);
    }
  });

  it('the advice waits on the event, names start_test_run and rules out a sleep per call', () => {
    expect(MACHINE_WAIT_ADVICE).toMatch(/tail --pid=<pid>/);
    expect(MACHINE_WAIT_ADVICE).toMatch(/start_test_run/);
    expect(MACHINE_WAIT_ADVICE).toMatch(/Never a sleep/);
  });
});
