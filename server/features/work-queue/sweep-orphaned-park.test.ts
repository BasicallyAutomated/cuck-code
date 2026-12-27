/**
 * A run parked `waiting_on_person` names the inbox item the person answers. When that item is gone or no longer open
 * (deleted, resolved, dismissed), nothing will ever answer it: the resume sweep must check the run's park again and,
 * when nothing else holds it, END it (never restart stale work), instead of leaving the run (and its session, "parked") stuck forever. Owner's "Long Research"
 * (2026-12-10): parked on an attention item that no longer existed; the person's messages queued behind it.
 */
import { describe, expect, it, vi } from 'vitest';
import type { ParkReason } from '@cuckcode/agent-runtime';
import type { WorkRunRow } from './repo.ts';
import type { WorkQueueState } from './state.ts';
import { ORPHANED_PARK, sweepQueue } from './sweep.ts';

function parkedRow(reason: ParkReason): WorkRunRow {
  return {
    id: 'run-1',
    user_id: 'u',
    org_id: 'o',
    project_id: 'p',
    work: JSON.stringify({ kind: 'turn', sessionId: 's1', input: 'hi' }),
    state: 'parked',
    parked: JSON.stringify(reason),
  } as unknown as WorkRunRow;
}

function stateWith(
  row: WorkRunRow,
  options: { readonly open: boolean; readonly held?: ParkReason | null },
): {
  readonly state: WorkQueueState;
  readonly resume: ReturnType<typeof vi.fn>;
  readonly endParked: ReturnType<typeof vi.fn>;
} {
  const resume = vi.fn(() => Promise.resolve(row));
  const endParked = vi.fn(() => Promise.resolve(row));
  const state = {
    queue: { recover: () => Promise.resolve(0), list: () => Promise.resolve([row]), resume, endParked },
    parkCheck: () => Promise.resolve(options.held ?? null),
    personWaitOpen: () => Promise.resolve(options.open),
    runner: null,
  } as unknown as WorkQueueState;
  return { state, resume, endParked };
}

const onPerson: ParkReason = { kind: 'waiting_on_person', attentionId: 'gone-item', personId: null };

describe('the resume sweep and a run parked on a person', () => {
  it('ends (never resumes) a run whose inbox item is gone or no longer open', async () => {
    const { state, resume, endParked } = stateWith(parkedRow(onPerson), { open: false });
    await sweepQueue(state, new Date());
    expect(endParked).toHaveBeenCalledWith('run-1', ORPHANED_PARK);
    expect(resume).not.toHaveBeenCalled();
  });

  it('leaves it parked while its item is still open (the person has not answered)', async () => {
    const { state, resume, endParked } = stateWith(parkedRow(onPerson), { open: true });
    const result = await sweepQueue(state, new Date());
    expect(resume).not.toHaveBeenCalled();
    expect(endParked).not.toHaveBeenCalled();
    expect(result.resumed).toBe(0);
  });

  it('leaves it parked when its item is gone but something else still holds it (a supervisor hold)', async () => {
    const other: ParkReason = { kind: 'waiting_on_person', attentionId: 'open-hold', personId: null };
    const { state, resume, endParked } = stateWith(parkedRow(onPerson), { open: false, held: other });
    await sweepQueue(state, new Date());
    expect(resume).not.toHaveBeenCalled();
    expect(endParked).not.toHaveBeenCalled();
  });
});
