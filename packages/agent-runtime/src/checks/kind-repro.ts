/**
 * The `repro` quality check (round two, lane TESTS; A5.45; ../modes/repro-first.ts): whether a bug fix is PROVEN by
 * its repro, a test that failed on the pre-fix tree (the negative control) and passes now. It reads the session's
 * record from the host (`REPRO_FIRST_RECORDS`, a host extension); it never runs tests itself.
 *
 *  - `passed`   the repro failed before the fix and passes now (with the selected regression tests);
 *  - `failed`   a bug fix that has no accepted repro yet, or whose repro does not pass yet (findings: what is missing);
 *  - `skipped`  not a bug fix (no record), the bug could not be reproduced or the fix was set aside for other work
 *               (UNPROVEN, said in the detail: never passed), or this host keeps no records.
 */
import { reproProof, type ReproRecord } from '../modes/repro-first.ts';
import { hostExtension, hostExtensionOf } from '../tools/agents/extension.ts';
import type { QualityCheck, QualityCheckAnswer } from './quality-check.ts';

export interface ReproRecordsPort {
  record(sessionId: string, signal: AbortSignal): Promise<ReproRecord | null>;
}

/** Where a host keeps its sessions' repro-first records, attached to the runtime's ports. */
export const REPRO_FIRST_RECORDS = hostExtension<ReproRecordsPort>('repro-first-records');

/** The check's answer for one record (null: the task is not a bug fix under repro first). */
export function reproAnswer(record: ReproRecord | null): QualityCheckAnswer {
  if (record === null) return { outcome: 'skipped', detail: 'not a bug fix under repro first', findings: [] };
  switch (reproProof(record)) {
    case 'proven':
      return {
        outcome: 'passed',
        detail: `the repro failed on the pre-fix tree and passes now (${record.reproFiles.join(', ')})`,
        findings: [],
      };
    case 'unproven':
      return {
        outcome: 'skipped',
        detail: `unproven: the bug could not be reproduced (tried: ${(record.tried ?? '').slice(0, 200)})`,
        findings: [],
      };
    case 'pending':
      if (record.phase === 'left')
        return {
          outcome: 'skipped',
          detail: 'unproven: the session moved on to other work before the fix was proven',
          findings: [],
        };
      return record.phase === 'reproducing'
        ? {
            outcome: 'failed',
            detail: 'no repro shown failing on the pre-fix tree yet',
            findings: [
              'write a test that reproduces the bug and submit it (submit_repro): it must fail on the code as it was',
            ],
          }
        : {
            outcome: 'failed',
            detail: 'the repro does not pass yet',
            findings: [
              `make the repro pass: ${record.reproFiles.join(', ')}${record.refusal === null ? '' : ` (${record.refusal})`}`,
            ],
          };
  }
}

export const reproCheck: QualityCheck = {
  kind: 'repro',
  async run({ task, ports, signal }) {
    const records = hostExtensionOf(ports, REPRO_FIRST_RECORDS);
    if (records === null) return { outcome: 'skipped', detail: 'this host keeps no repro-first records', findings: [] };
    return reproAnswer(await records.record(task.sessionId, signal));
  },
};
