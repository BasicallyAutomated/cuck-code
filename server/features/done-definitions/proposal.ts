/**
 * `/init`'s definition of done (DESIGN § Project initialization: "build, test and run commands, proven by actually
 * running them in a sandbox. The definition of done is drawn from what works"). Pure: the commands an `/init` run
 * reported become checks, proven ones only; every proven one is required; a dev server or a command that failed is
 * listed with why and left out. Mutation testing is on, so tests the agent adds later must catch planted bugs.
 */
import type { DoneCheck, DoneDefinition } from '../../../packages/agent-runtime/src/contract/done.ts';
import type { CodeInitCommand } from '../../../src/api/contract/index.ts';

export const DEFAULT_MUTATION: DoneDefinition['mutation'] = { enabled: true, maxMutants: 8, timeoutMs: 120_000 };

export interface DoneDraft {
  readonly checks: readonly DoneCheck[];
  readonly required: readonly string[];
  readonly mutation: DoneDefinition['mutation'];
  readonly unproven: readonly { readonly command: string; readonly note: string }[];
}

export function draftFromCommands(commands: readonly CodeInitCommand[]): DoneDraft {
  const checks: DoneCheck[] = [];
  const unproven: { command: string; note: string }[] = [];
  const used = new Set<string>();
  const idFor = (base: string): string => {
    let id = base;
    for (let n = 2; used.has(id); n += 1) id = `${base}-${String(n)}`;
    used.add(id);
    return id;
  };
  for (const command of commands) {
    if (!command.proven || command.purpose === 'dev') {
      unproven.push({
        command: command.command,
        note: command.note ?? (command.purpose === 'dev' ? 'a server that does not exit' : 'not proven'),
      });
      continue;
    }
    if (checks.some((check) => 'command' in check && check.command === command.command)) continue;
    const id = idFor(command.purpose);
    if (command.purpose === 'test') checks.push({ kind: 'tests', id, command: command.command, filter: null });
    else if (command.purpose === 'build') checks.push({ kind: 'build', id, command: command.command });
    else checks.push({ kind: 'command', id, label: command.purpose, command: command.command, expectExit: 0 });
  }
  return { checks, required: checks.map((check) => check.id), mutation: DEFAULT_MUTATION, unproven };
}
