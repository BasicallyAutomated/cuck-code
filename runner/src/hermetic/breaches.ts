/**
 * Reading a hermetic run's breaches back (A3.29): the guard's JSON lines, the shims' tab-separated lines, the egress
 * proxy's refusals and anything left in the trap over the real home, as one list with duplicates folded (a test that
 * retries one host ten times is one breach), and each one said in a sentence.
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { EgressLogEntry } from '../egress/log.ts';
import { HERMETIC_COPY, type HermeticLocale } from './copy.ts';
import type { Breach, BreachKind } from './types.ts';

const KINDS = new Set<BreachKind>(['browser', 'home-write', 'home-read', 'write', 'network', 'socket']);
const isKind = (value: unknown): value is BreachKind => typeof value === 'string' && KINDS.has(value as BreachKind);
const orNull = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

/** One line of the log as a breach, or null for a line that is not one (a torn write at teardown). */
export function parseLine(line: string): Breach | null {
  if (line.startsWith('shim\t')) {
    const [, kind, test, file, target] = line.split('\t');
    if (!isKind(kind)) return null;
    return { kind, target: (target ?? '').trim(), test: orNull(test), file: orNull(file), source: 'shim' };
  }
  try {
    const value: unknown = JSON.parse(line);
    if (typeof value !== 'object' || value === null) return null;
    const record = value as Record<string, unknown>;
    if (!isKind(record['kind']) || typeof record['target'] !== 'string') return null;
    return {
      kind: record['kind'],
      target: record['target'],
      test: orNull(record['test']),
      file: orNull(record['file']),
      source: 'process',
    };
  } catch {
    return null;
  }
}

export async function readLog(file: string): Promise<Breach[]> {
  const text = await readFile(file, 'utf8').catch(() => '');
  return text
    .split('\n')
    .map(parseLine)
    .filter((breach): breach is Breach => breach !== null);
}

/** A request the run's proxy refused: another program (curl, a package manager) tried an undeclared host. */
export function fromProxy(entries: readonly EgressLogEntry[]): Breach[] {
  return entries
    .filter((entry) => entry.decision === 'refused')
    .map((entry) => ({
      kind: 'network' as const,
      target: `${entry.host}:${String(entry.port)} (${entry.reason})`,
      test: null,
      file: null,
      source: 'proxy' as const,
    }));
}

/** Files left in the trap over the real home: a program the guard could not see wrote there. */
export async function fromTrap(trap: string, realHome: string): Promise<Breach[]> {
  const found: Breach[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && depth < 6 && found.length < 50) await walk(full, depth + 1);
      else if (!entry.isDirectory()) {
        found.push({
          kind: 'home-write',
          target: path.join(realHome, path.relative(trap, full)),
          test: null,
          file: null,
          source: 'trap',
        });
      }
    }
  };
  await walk(trap, 0);
  return found;
}

/**
 * Folds duplicates: the same kind, target and test is one breach. A shim line that repeats what the guard already
 * named (the guard sent the opener to a shim) is folded into the guard's, which knows the test.
 */
export function fold(breaches: readonly Breach[]): Breach[] {
  const seen = new Map<string, Breach>();
  for (const breach of breaches) {
    const key = `${breach.kind}\0${breach.target}\0${breach.test ?? ''}`;
    if (!seen.has(key)) seen.set(key, breach);
  }
  return [...seen.values()];
}

/** "suite › case: tried to reach x:443, a host this run does not declare". */
export function describeBreach(breach: Breach, locale: HermeticLocale = 'en'): string {
  const copy = HERMETIC_COPY[locale];
  return `${breach.test ?? copy.unnamed}: ${copy.kind[breach.kind](breach.target)}`;
}
