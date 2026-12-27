/**
 * A3.16, the worker's side (idle.ts): the three signals read from the shapes logind and Windows really print, and
 * "unknown" staying unknown everywhere a probe cannot tell. The hub's side (an idle-only machine takes no job while its
 * person is active) is tests/unit/fleet/policy.test.ts; the real Windows probe is idle.windows.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { isAway } from '../../../tool-host/src/protocol/index.ts';
import { parseNvidiaSmi } from './capabilities.ts';
import {
  consoleSessionId,
  isOutsideHours,
  linuxSignals,
  parseProperties,
  parseWindowsIdle,
  readIdleReport,
  type Exec,
} from './idle.ts';

const NOW = Date.parse('2026-11-16T15:00:00Z');

/** `loginctl` answers keyed by the command line, as a Linux desktop prints them. */
function logind(sessions: Record<string, string>): Exec {
  return (file, args) => {
    if (file !== 'loginctl') return Promise.resolve(null);
    if (args[0] === 'list-sessions') {
      return Promise.resolve(
        Object.keys(sessions)
          .map((id) => `${id} 1000 person seat0 tty2`)
          .join('\n'),
      );
    }
    return Promise.resolve(sessions[args[1] ?? ''] ?? null);
  };
}
const desktop = (extra: string): string => `Type=wayland\nRemote=no\nActive=yes\nSeat=seat0\n${extra}\n`;

describe('Linux: logind', () => {
  it('a desktop in use is not idle and not locked', async () => {
    const report = await readIdleReport({
      platform: 'linux',
      now: () => NOW,
      exec: logind({ '2': desktop('IdleHint=no\nIdleSinceHint=0\nLockedHint=no') }),
    });
    expect(report).toEqual({ inputIdleSeconds: 0, screenLocked: false, outsideHours: null, sampledAt: NOW });
    expect(isAway(report, 300)).toBe(false);
  });

  it('an idle desktop reports how long, and it is away past the threshold', async () => {
    const since = (NOW - 900_000) * 1000;
    const report = await readIdleReport({
      platform: 'linux',
      now: () => NOW,
      exec: logind({ '2': desktop(`IdleHint=yes\nIdleSinceHint=${String(since)}\nLockedHint=no`) }),
    });
    expect(report.inputIdleSeconds).toBe(900);
    expect(isAway(report, 300)).toBe(true);
    expect(isAway(report, 3600)).toBe(false);
  });

  it('a locked screen is away whatever the input says', async () => {
    const report = await readIdleReport({
      platform: 'linux',
      now: () => NOW,
      exec: logind({ '2': desktop('IdleHint=no\nIdleSinceHint=0\nLockedHint=yes') }),
    });
    expect(report.screenLocked).toBe(true);
    expect(isAway(report, 300)).toBe(true);
  });

  it('no one signed in at the console counts as locked; a remote session is not the console', async () => {
    const none = await readIdleReport({ platform: 'linux', now: () => NOW, exec: logind({}) });
    expect(none.screenLocked).toBe(true);
    const remote = await readIdleReport({
      platform: 'linux',
      now: () => NOW,
      exec: logind({ '7': 'Type=tty\nRemote=yes\nActive=yes\nSeat=\nIdleHint=no\nLockedHint=no\n' }),
    });
    expect(remote.screenLocked).toBe(true);
  });

  it('NEGATIVE CONTROL: without loginctl every signal is unknown, never away', async () => {
    const report = await readIdleReport({ platform: 'linux', now: () => NOW, exec: () => Promise.resolve(null) });
    expect(report).toEqual({ inputIdleSeconds: null, screenLocked: null, outsideHours: null, sampledAt: NOW });
    expect(isAway(report, 1)).toBe(false);
  });

  it('a hint logind does not give stays unknown', () => {
    const props = parseProperties('IdleHint=\nLockedHint=\n');
    expect(linuxSignals(props, NOW)).toEqual({ inputIdleSeconds: null, screenLocked: null });
  });

  it('picks the active local seat session among several', () => {
    const details = new Map([
      ['1', parseProperties('Type=tty\nRemote=yes\nActive=yes\nSeat=')],
      ['2', parseProperties('Type=x11\nRemote=no\nActive=no\nSeat=seat0')],
      ['3', parseProperties('Type=wayland\nRemote=no\nActive=yes\nSeat=seat0')],
    ]);
    expect(consoleSessionId('1 a\n2 b\n3 c\n', details)).toBe('3');
  });
});

describe('Windows: GetLastInputInfo and the lock screen', () => {
  it('reads the idle milliseconds as seconds, and -1 or noise as unknown', () => {
    expect(parseWindowsIdle('745123\r\n')).toBe(745);
    expect(parseWindowsIdle('-1')).toBeNull();
    expect(parseWindowsIdle('Add-Type : error')).toBeNull();
    expect(parseWindowsIdle(null)).toBeNull();
  });

  it('asks for the session check by default, and for the raw call only when told', async () => {
    const seen: string[] = [];
    const exec: Exec = (file, args) => {
      if (file === 'powershell.exe') seen.push(args.at(-1) ?? '');
      return Promise.resolve(file === 'powershell.exe' ? '-1' : '');
    };
    const guarded = await readIdleReport({ platform: 'win32', now: () => NOW, exec });
    expect(guarded.inputIdleSeconds).toBeNull();
    await readIdleReport({ platform: 'win32', now: () => NOW, exec, interactiveOnly: false });
    expect(seen[0]).toContain('SessionId -eq 0');
    expect(seen[1]).not.toContain('SessionId');
  });

  it('LogonUI running means locked; an INFO line means not; nothing means unknown', async () => {
    const run = (tasklist: string | null): Promise<boolean | null> =>
      readIdleReport({
        platform: 'win32',
        now: () => NOW,
        exec: (file) => Promise.resolve(file === 'powershell.exe' ? '1000' : tasklist),
      }).then((report) => report.screenLocked);
    expect(await run('"LogonUI.exe","1234","Console","1","40,000 K"\r\n')).toBe(true);
    expect(await run('INFO: No tasks are running which match the specified criteria.\r\n')).toBe(false);
    expect(await run(null)).toBeNull();
  });
});

describe('outside hours', () => {
  const hours = { timeZone: 'America/Chicago', days: [1, 2, 3, 4, 5], startMinute: 8 * 60, endMinute: 18 * 60 };
  it('is inside on a weekday at nine, outside at night and on the weekend, and null without a schedule', () => {
    expect(isOutsideHours(hours, Date.parse('2026-11-16T15:00:00Z'))).toBe(false); // Monday 09:00 Chicago
    expect(isOutsideHours(hours, Date.parse('2026-11-17T05:00:00Z'))).toBe(true); // Monday 23:00
    expect(isOutsideHours(hours, Date.parse('2026-11-21T17:00:00Z'))).toBe(true); // Saturday noon
    expect(isOutsideHours(null, NOW)).toBeNull();
    expect(isOutsideHours({ ...hours, timeZone: 'Not/AZone' }, NOW)).toBeNull();
  });

  it('hours that cross midnight run into the next morning', () => {
    const night = { timeZone: 'UTC', days: [1], startMinute: 22 * 60, endMinute: 6 * 60 };
    expect(isOutsideHours(night, Date.parse('2026-11-17T03:00:00Z'))).toBe(false); // Tuesday 03:00, Monday's shift
    expect(isOutsideHours(night, Date.parse('2026-11-17T12:00:00Z'))).toBe(true);
  });

  it('feeds the report: a machine outside its hours is away with recent input', async () => {
    const report = await readIdleReport({
      platform: 'darwin',
      now: () => Date.parse('2026-11-17T05:00:00Z'),
      hours,
    });
    expect(report.outsideHours).toBe(true);
    expect(isAway(report, 300)).toBe(true);
  });
});

describe('capabilities', () => {
  it('reads nvidia-smi: one card per line, MiB to bytes, a missing tool is no GPU', () => {
    expect(parseNvidiaSmi('NVIDIA GeForce RTX 3080, 10240\nNVIDIA RTX A2000, 6144\n')).toEqual([
      { vendor: 'nvidia', name: 'NVIDIA GeForce RTX 3080', vramBytes: 10240 * 1024 ** 2 },
      { vendor: 'nvidia', name: 'NVIDIA RTX A2000', vramBytes: 6144 * 1024 ** 2 },
    ]);
    expect(parseNvidiaSmi(null)).toEqual([]);
    expect(parseNvidiaSmi('Some GPU, [N/A]')[0]?.vramBytes).toBeNull();
  });
});
