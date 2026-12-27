/**
 * A machine named the way a person or a model names one: its id (`m_…`, `hub-…`, `ssh-…`), its name, its display
 * name, its hostname (with or without the domain), or one of its addresses, case-insensitively. An unknown name
 * answers "did you mean …?" with the closest names, never a guess: `ssh` and `copy_files` act on what this returns.
 */
import type { MachineView } from './index.ts';
import { machineDisplayName } from './index.ts';

/** Every name a machine answers to, lower case (the aliases its swarm ssh_config Host line carries too). */
export function machineAliases(machine: MachineView): readonly string[] {
  const names = new Set<string>();
  const add = (value: string | undefined): void => {
    const name = value?.trim().toLowerCase();
    if (name === undefined || name === '' || /\s/.test(name)) return;
    names.add(name);
  };
  add(machine.machineId);
  add(machine.name);
  add(machine.hostname);
  add(machine.hostname?.split('.')[0]);
  for (const address of machine.addresses ?? []) add(address);
  // A display name with spaces ("Office PC") answers as one word too ("studio-pc").
  const display = (machine.displayName ?? machineDisplayName(machine)).trim().toLowerCase();
  if (!display.includes('(')) add(display.replace(/\s+/g, '-'));
  add(machine.name.trim().toLowerCase().replace(/\s+/g, '-'));
  return [...names].filter((name) => name !== 'localhost' && name !== 'localhost.localdomain');
}

export type MachineMatch =
  { readonly ok: true; readonly machine: MachineView } | { readonly ok: false; readonly message: string };

/** Levenshtein distance, bounded (names are short). */
function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0] ?? 0;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const kept = row[j] ?? 0;
      row[j] = Math.min((row[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = kept;
    }
  }
  return row[b.length] ?? 0;
}

/** The one machine `name` names among `machines`, or why not (unknown: the closest names; ambiguous: each). */
export function findMachine(machines: readonly MachineView[], name: string): MachineMatch {
  // "Office PC" is asked as its one-word alias ("studio-pc").
  const wanted = name.trim().toLowerCase().replace(/\s+/g, '-');
  if (wanted === '') return { ok: false, message: 'Name a machine (its name, hostname or id from list_machines).' };
  const exact = machines.filter((machine) => machine.machineId.toLowerCase() === wanted);
  if (exact.length === 1 && exact[0] !== undefined) return { ok: true, machine: exact[0] };
  const named = machines.filter((machine) => machineAliases(machine).includes(wanted));
  if (named.length === 1 && named[0] !== undefined) return { ok: true, machine: named[0] };
  if (named.length > 1)
    return {
      ok: false,
      message: `"${name}" names ${String(named.length)} machines: ${named
        .map((machine) => `${machine.displayName ?? machine.name} (${machine.machineId})`)
        .join(', ')}. Use its id.`,
    };
  const scored = machines
    .map((machine) => ({
      machine,
      score: Math.min(...machineAliases(machine).map((alias) => distance(alias, wanted))),
    }))
    .sort((a, b) => a.score - b.score)
    .slice(0, 3)
    .filter((entry) => entry.score <= Math.max(3, Math.floor(wanted.length / 2)));
  const known =
    machines.length === 0
      ? ' You may use no machines (list_machines says why).'
      : ` Machines you may use: ${machines.map((machine) => machine.displayName ?? machine.name).join(', ')}.`;
  return {
    ok: false,
    message:
      scored.length === 0
        ? `No machine is named "${name}".${known}`
        : `No machine is named "${name}". Did you mean ${scored
            .map((entry) => `"${entry.machine.displayName ?? entry.machine.name}" (${entry.machine.machineId})`)
            .join(' or ')}?`,
  };
}
