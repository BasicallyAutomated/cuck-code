/**
 * `proc.list` for the Node host: the machine's processes and the TCP ports they listen on, read-only. On Linux it
 * reads /proc (cmdline, and the socket inodes in /proc/net/tcp{,6} matched to each process's open fds); without /proc
 * it parses `ps` and `ss` output. It never signals anything.
 */
import { execFile } from 'node:child_process';
import { readdir, readFile, readlink } from 'node:fs/promises';
import type { HostProcessList } from '../host/types.ts';
import type { ProcListEntry, ProcListOutput } from '../protocol/tools.ts';

const MAX_ENTRIES = 200;
const MAX_COMMAND_CHARS = 300;

/** The LISTEN rows of /proc/net/tcp or tcp6: port and socket inode. */
export function parseNetTcp(text: string): readonly { readonly port: number; readonly inode: string }[] {
  const rows: { port: number; inode: string }[] = [];
  for (const line of text.split('\n').slice(1)) {
    const fields = line.trim().split(/\s+/);
    if (fields[3] !== '0A') continue;
    const port = Number.parseInt(fields[1]?.split(':')[1] ?? '', 16);
    const inode = fields[9];
    if (Number.isFinite(port) && inode !== undefined) rows.push({ port, inode });
  }
  return rows;
}

/** `ps -eo pid=,args=` lines. */
export function parsePs(text: string): readonly { readonly pid: number; readonly command: string }[] {
  const rows: { pid: number; command: string }[] = [];
  for (const line of text.split('\n')) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (match?.[1] !== undefined) rows.push({ pid: Number(match[1]), command: match[2] ?? '' });
  }
  return rows;
}

/** `ss -ltnpH` lines: port and the pids named in `users:(("node",pid=12,fd=3))`. */
export function parseSs(text: string): readonly { readonly port: number; readonly pid: number }[] {
  const rows: { port: number; pid: number }[] = [];
  for (const line of text.split('\n')) {
    const fields = line.trim().split(/\s+/);
    const local = fields[3];
    const port = Number(local?.slice(local.lastIndexOf(':') + 1));
    if (!Number.isFinite(port) || local === undefined) continue;
    for (const match of line.matchAll(/pid=(\d+)/g)) rows.push({ port, pid: Number(match[1]) });
  }
  return rows;
}

function run(file: string, args: readonly string[], signal: AbortSignal): Promise<string> {
  return new Promise((resolve) => {
    execFile(file, [...args], { signal, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
      resolve(error === null ? stdout : '');
    });
  });
}

async function viaProc(signal: AbortSignal): Promise<readonly ProcListEntry[] | null> {
  let names: string[];
  try {
    names = await readdir('/proc');
  } catch {
    return null;
  }
  const listening = new Map<string, number>();
  for (const table of ['/proc/net/tcp', '/proc/net/tcp6']) {
    const text = await readFile(table, 'utf8').catch(() => '');
    for (const row of parseNetTcp(text)) listening.set(row.inode, row.port);
  }
  const entries: ProcListEntry[] = [];
  for (const name of names) {
    if (signal.aborted) break;
    if (!/^\d+$/.test(name)) continue;
    const raw = await readFile(`/proc/${name}/cmdline`, 'utf8').catch(() => null);
    if (raw === null) continue;
    const command =
      raw.replaceAll('\0', ' ').trim() || (await readFile(`/proc/${name}/comm`, 'utf8').catch(() => '')).trim();
    if (command === '') continue;
    const ports = new Set<number>();
    if (listening.size > 0) {
      const fds = await readdir(`/proc/${name}/fd`).catch(() => [] as string[]);
      for (const fd of fds) {
        const target = await readlink(`/proc/${name}/fd/${fd}`).catch(() => '');
        const inode = /^socket:\[(\d+)\]$/.exec(target)?.[1];
        const port = inode === undefined ? undefined : listening.get(inode);
        if (port !== undefined) ports.add(port);
      }
    }
    entries.push({
      pid: Number(name),
      command: command.slice(0, MAX_COMMAND_CHARS),
      ports: [...ports].sort((a, b) => a - b),
    });
  }
  return entries;
}

async function viaPs(signal: AbortSignal): Promise<readonly ProcListEntry[]> {
  const processes = parsePs(await run('ps', ['-eo', 'pid=,args='], signal));
  const ports = new Map<number, Set<number>>();
  for (const row of parseSs(await run('ss', ['-ltnpH'], signal))) {
    const set = ports.get(row.pid) ?? new Set<number>();
    set.add(row.port);
    ports.set(row.pid, set);
  }
  return processes.map((row) => ({
    pid: row.pid,
    command: row.command.slice(0, MAX_COMMAND_CHARS),
    ports: [...(ports.get(row.pid) ?? [])].sort((a, b) => a - b),
  }));
}

export class NodeProcessList implements HostProcessList {
  async list(input: { readonly port?: number; readonly name?: string }, signal: AbortSignal): Promise<ProcListOutput> {
    const all = (await viaProc(signal)) ?? (await viaPs(signal));
    const name = input.name?.toLowerCase();
    const matched = all
      .filter((entry) => input.port === undefined || entry.ports.includes(input.port))
      .filter((entry) => name === undefined || entry.command.toLowerCase().includes(name))
      .sort((a, b) => a.pid - b.pid);
    return { processes: matched.slice(0, MAX_ENTRIES), truncated: matched.length > MAX_ENTRIES };
  }
}
