/**
 * Which process listens on a loopback TCP port, and a process's parent, on each desktop OS the native suite runs on
 * (tests/native/specs/engine.e2e.ts). Linux reads /proc (no `ss` needed in the builders); macOS asks `lsof` and `ps`;
 * Windows asks PowerShell (Get-NetTCPConnection, Win32_Process). `null` when the answer cannot be found.
 */
import { execFile } from 'node:child_process';
import { readdir, readFile, readlink } from 'node:fs/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);

async function output(command: string, args: readonly string[]): Promise<string | null> {
  try {
    return (await run(command, [...args], { windowsHide: true })).stdout;
  } catch {
    return null;
  }
}

function firstNumber(text: string | null): number | null {
  const match = /\d+/.exec(text ?? '');
  return match ? Number(match[0]) : null;
}

function powershell(script: string): Promise<string | null> {
  return output('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
}

async function linuxListeningPid(port: number): Promise<number | null> {
  const hex = port.toString(16).toUpperCase().padStart(4, '0');
  const table = await readFile('/proc/net/tcp', 'utf8');
  // local_address, state 0A = LISTEN, inode is column 9
  const row = table
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .find((columns) => columns[1]?.endsWith(`:${hex}`) === true && columns[3] === '0A');
  const inode = row?.[9];
  if (inode === undefined) return null;
  for (const entry of await readdir('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      for (const fd of await readdir(`/proc/${entry}/fd`)) {
        if ((await readlink(`/proc/${entry}/fd/${fd}`)) === `socket:[${inode}]`) return Number(entry);
      }
    } catch {
      // not ours, or gone
    }
  }
  return null;
}

async function linuxParentPid(pid: number): Promise<number | null> {
  try {
    const stat = await readFile(`/proc/${String(pid)}/stat`, 'utf8');
    // pid (comm) state ppid ...: comm may hold spaces and parentheses, so cut after the LAST ')'.
    return Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
  } catch {
    return null;
  }
}

/** The pid that listens on `port` (TCP, loopback or any address). */
export async function listeningPid(port: number): Promise<number | null> {
  switch (process.platform) {
    case 'linux':
      return linuxListeningPid(port);
    case 'darwin':
      return firstNumber(await output('lsof', ['-nP', `-iTCP:${String(port)}`, '-sTCP:LISTEN', '-t']));
    case 'win32':
      return firstNumber(
        await powershell(
          `(Get-NetTCPConnection -State Listen -LocalPort ${String(port)} -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess`,
        ),
      );
    default:
      return null;
  }
}

/** The parent pid of `pid`. */
export async function parentPid(pid: number): Promise<number | null> {
  switch (process.platform) {
    case 'linux':
      return linuxParentPid(pid);
    case 'darwin':
      return firstNumber(await output('ps', ['-o', 'ppid=', '-p', String(pid)]));
    case 'win32':
      return firstNumber(
        await powershell(`(Get-CimInstance Win32_Process -Filter "ProcessId=${String(pid)}").ParentProcessId`),
      );
    default:
      return null;
  }
}
