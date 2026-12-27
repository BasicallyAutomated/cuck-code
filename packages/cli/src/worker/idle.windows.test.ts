/**
 * A3.16, the Windows leg: the REAL probe (PowerShell, user32 `GetLastInputInfo`, `tasklist`) run in the user's own
 * space on a Windows machine, through `rq run --class windows`. It reads and changes nothing: it makes no input, opens
 * no window and touches no app or setting. Skipped everywhere else (named in the lane report).
 *
 * In an SSH session (Session 0) no input is visible, so the idle number may be unknown or a plain count; what is
 * asserted is the shape and the honesty: a finite non-negative whole number or null, a boolean or null, the time now.
 */
import { describe, expect, it } from 'vitest';
import { isAway } from '../../../tool-host/src/protocol/index.ts';
import { readIdleReport } from './idle.ts';

describe.runIf(process.platform === 'win32')('the real Windows probe', () => {
  it('answers three honest signals', async () => {
    const before = Date.now();
    const report = await readIdleReport();
    expect(report.sampledAt).toBeGreaterThanOrEqual(before);
    if (report.inputIdleSeconds !== null) {
      expect(Number.isInteger(report.inputIdleSeconds)).toBe(true);
      expect(report.inputIdleSeconds).toBeGreaterThanOrEqual(0);
    }
    expect([true, false, null]).toContain(report.screenLocked);
    expect(report.outsideHours).toBeNull();
    // A host that told us nothing is never away.
    if (report.inputIdleSeconds === null && report.screenLocked === null) expect(isAway(report, 1)).toBe(false);
  });

  it('with the PowerShell missing the probe answers unknown, not an error', async () => {
    const report = await readIdleReport({ exec: () => Promise.resolve(null) });
    expect(report.inputIdleSeconds).toBeNull();
    expect(report.screenLocked).toBeNull();
  });
});
