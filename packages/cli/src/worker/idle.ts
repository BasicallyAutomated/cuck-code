/**
 * Whether this machine's person is away (ledger A3.16; DESIGN.md § Harness ideas 10), read by the worker and sent to the
 * hub as the protocol's `IdleReport`. Three separate signals, each `null` when this host cannot tell:
 *
 *   inputIdleSeconds  Linux: logind's `IdleHint` / `IdleSinceHint` of the console session. Windows: `GetLastInputInfo`
 *                     against `GetTickCount64`, which answers for the session the worker itself runs in.
 *   screenLocked      Linux: logind's `LockedHint`; no local console session at all counts as locked (nobody is signed
 *                     in). Windows: `LogonUI.exe` is running (the lock and sign-in screen).
 *   outsideHours      the worker's own working hours (config), read in their time zone; null with no schedule.
 *
 * Nothing here moves the pointer, types a key or changes a setting: it only reads. The probes take an `exec` so a test
 * feeds them the host's real output shapes; the default runs the program with a short timeout and answers null on any
 * failure, which the hub reads as "unknown", never as "away".
 */
import { execFile } from 'node:child_process';
import type { IdleReport } from '../../../tool-host/src/protocol/index.ts';

/** Runs a program; its stdout, or null when it is missing, failed or timed out. */
export type Exec = (file: string, args: readonly string[]) => Promise<string | null>;

/** The hours the machine's person works: outside them the machine counts as away. */
export interface WorkHours {
  /** An IANA zone: the clock the hours are read in. */
  readonly timeZone: string;
  /** ISO weekdays, 1 = Monday. */
  readonly days: readonly number[];
  readonly startMinute: number;
  /** 1-1440; at or before the start the hours cross midnight. */
  readonly endMinute: number;
}

export interface IdleProbeOptions {
  readonly platform?: NodeJS.Platform;
  readonly exec?: Exec;
  readonly now?: () => number;
  readonly hours?: WorkHours | null;
  /**
   * Windows only. Default true: a worker that does not run in the person's own session (a service, an SSH login: Session
   * 0) cannot see their input, and `GetLastInputInfo` there answers the time since ITS session last had any, which is
   * days. That would read as "away" while the person is typing, so the idle time is unknown instead. False reads it
   * anyway (the proof harness does, to check the call itself).
   */
  readonly interactiveOnly?: boolean;
}

const EXEC_TIMEOUT_MS = 4_000;

export const runProgram: Exec = (file, args) =>
  new Promise((resolve) => {
    execFile(file, [...args], { timeout: EXEC_TIMEOUT_MS, windowsHide: true, maxBuffer: 1 << 20 }, (error, stdout) => {
      resolve(error === null ? stdout : null);
    });
  });

const WEEKDAYS: Readonly<Record<string, number>> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

/** True when `at` is outside `hours`; null when the hours cannot be read (an unknown zone). */
export function isOutsideHours(hours: WorkHours | null | undefined, at: number): boolean | null {
  if (hours === null || hours === undefined) return null;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: hours.timeZone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(at));
  } catch {
    return null;
  }
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((entry) => entry.type === type)?.value ?? '';
  const weekday = WEEKDAYS[part('weekday')];
  if (weekday === undefined) return null;
  const minute = Number(part('hour')) * 60 + Number(part('minute'));
  const { startMinute: start, endMinute: end } = hours;
  const previous = weekday === 1 ? 7 : weekday - 1;
  const inside =
    start < end
      ? hours.days.includes(weekday) && minute >= start && minute < end
      : (hours.days.includes(weekday) && minute >= start) || (hours.days.includes(previous) && minute < end);
  return !inside;
}

/** `Key=Value` lines as `loginctl show` prints them. */
export function parseProperties(text: string): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const line of text.split('\n')) {
    const at = line.indexOf('=');
    if (at > 0) map.set(line.slice(0, at).trim(), line.slice(at + 1).trim());
  }
  return map;
}

interface Signals {
  readonly inputIdleSeconds: number | null;
  readonly screenLocked: boolean | null;
}

const UNKNOWN: Signals = { inputIdleSeconds: null, screenLocked: null };

/** The console session of a `loginctl list-sessions --no-legend` listing: the active local one with a seat. */
export function consoleSessionId(
  listing: string,
  details: ReadonlyMap<string, ReadonlyMap<string, string>>,
): string | null {
  for (const line of listing.split('\n')) {
    const id = line.trim().split(/\s+/)[0];
    if (id === undefined || id === '') continue;
    const props = details.get(id);
    if (props === undefined) continue;
    const graphical = ['x11', 'wayland', 'mir'].includes(props.get('Type') ?? '');
    if (props.get('Remote') === 'no' && props.get('Active') === 'yes' && (graphical || props.get('Seat') !== '')) {
      return id;
    }
  }
  return null;
}

/** logind's answer for one session: its idle time (only when it says idle) and whether it is locked. */
export function linuxSignals(props: ReadonlyMap<string, string>, nowMs: number): Signals {
  const locked = props.get('LockedHint');
  const idle = props.get('IdleHint');
  // IdleSinceHint is microseconds since the epoch; 0 when the session is not idle.
  const since = Number(props.get('IdleSinceHint') ?? '0') / 1000;
  return {
    screenLocked: locked === 'yes' ? true : locked === 'no' ? false : null,
    inputIdleSeconds:
      idle === 'yes' && since > 0 && since <= nowMs ? Math.floor((nowMs - since) / 1000) : idle === 'no' ? 0 : null,
  };
}

async function linux(exec: Exec, nowMs: number): Promise<Signals> {
  const listing = await exec('loginctl', ['list-sessions', '--no-legend']);
  if (listing === null) return UNKNOWN;
  const details = new Map<string, ReadonlyMap<string, string>>();
  for (const line of listing.split('\n')) {
    const id = line.trim().split(/\s+/)[0];
    if (id === undefined || id === '') continue;
    const shown = await exec('loginctl', [
      'show-session',
      id,
      '-p',
      'Type,Remote,Active,Seat,IdleHint,IdleSinceHint,LockedHint',
    ]);
    if (shown !== null) details.set(id, parseProperties(shown));
  }
  const console_ = consoleSessionId(listing, details);
  // Nobody signed in at the console: the screen is as good as locked, and nobody is there to disturb.
  if (console_ === null) return { inputIdleSeconds: null, screenLocked: true };
  const props = details.get(console_);
  return props === undefined ? UNKNOWN : linuxSignals(props, nowMs);
}

/**
 * The PowerShell that reads the idle milliseconds (GetLastInputInfo against GetTickCount64): prints one integer, or -1
 * when it cannot know (the call failed, or `interactiveOnly` and this is Session 0).
 */
export const windowsIdleScript = (interactiveOnly: boolean): string =>
  [
    "Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices;",
    'public static class CcIdle {',
    '[StructLayout(LayoutKind.Sequential)] struct LII { public uint cbSize; public uint dwTime; }',
    '[DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LII plii);',
    '[DllImport("kernel32.dll")] static extern ulong GetTickCount64();',
    'public static long IdleMs() { LII i = new LII(); i.cbSize = (uint)Marshal.SizeOf(typeof(LII));',
    'if (!GetLastInputInfo(ref i)) return -1;',
    "return (long)((GetTickCount64() & 0xFFFFFFFFUL) - i.dwTime) & 0xFFFFFFFFL; } }';",
    interactiveOnly
      ? 'if ([System.Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0) { -1 } else { [CcIdle]::IdleMs() }'
      : '[CcIdle]::IdleMs()',
  ].join(' ');

/** The idle seconds from the script's output, or null when it printed nothing usable (-1: the call failed). */
export function parseWindowsIdle(output: string | null): number | null {
  const value = Number(output?.trim());
  return output === null || !Number.isFinite(value) || value < 0 ? null : Math.floor(value / 1000);
}

async function windows(exec: Exec, interactiveOnly: boolean): Promise<Signals> {
  const idle = await exec('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    windowsIdleScript(interactiveOnly),
  ]);
  const logon = await exec('tasklist.exe', ['/FI', 'IMAGENAME eq LogonUI.exe', '/FO', 'CSV', '/NH']);
  return {
    inputIdleSeconds: parseWindowsIdle(idle),
    // `tasklist` prints the process when it runs and an INFO line when it does not; no output at all is unknown.
    screenLocked: logon === null || logon.trim() === '' ? null : /LogonUI\.exe/i.test(logon),
  };
}

/** Reads the three signals now. */
export async function readIdleReport(options: IdleProbeOptions = {}): Promise<IdleReport> {
  const exec = options.exec ?? runProgram;
  const nowMs = (options.now ?? Date.now)();
  const platform = options.platform ?? process.platform;
  const signals =
    platform === 'linux'
      ? await linux(exec, nowMs)
      : platform === 'win32'
        ? await windows(exec, options.interactiveOnly ?? true)
        : UNKNOWN;
  return {
    inputIdleSeconds: signals.inputIdleSeconds,
    screenLocked: signals.screenLocked,
    outsideHours: isOutsideHours(options.hours, nowMs),
    sampledAt: nowMs,
  };
}
