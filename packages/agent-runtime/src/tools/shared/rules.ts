/**
 * Allow and deny rules (A2.14), in the CLI's `TOOL_GROUPS` grammar: a spec names ONE tool (`read_file`, or a host tool
 * such as `fs.read`), a GROUP (`files`, `commands`, `git`, `tests`, `checkpoints`, or any tool folder), a FAMILY
 * (`fs.*`) or a COMMAND PATTERN (`run_command(npm test*)`, `cmd.run(git push*)`). A denial always wins over an allow,
 * whatever order the rules came in; an allow lets a tool skip the person's prompt (never `plan` mode's refusal).
 *
 * A pattern with `*` matches the whole command line, `*` standing for anything; one without `*` matches the command
 * exactly or as its leading words (`npm test` matches `npm test -- --watch`, not `npm testing`).
 */
import { TOOL_GROUPS as HOST_GROUPS } from './groups.ts';

export interface ToolRuleSpecs {
  readonly allow: readonly string[];
  readonly deny: readonly string[];
}

export type RuleVerdict = 'deny' | 'allow' | 'none';

interface CommandRule {
  /** The tool the rule names plus the host tools it runs, so `run_command(...)` also answers the host's own ask. */
  readonly tools: readonly string[];
  readonly pattern: RegExp;
}

interface Compiled {
  readonly names: ReadonlySet<string>;
  readonly families: readonly string[];
  readonly commands: readonly CommandRule[];
}

/** One rule as written, compiled alone, so a ruling can name the rule that made it (A2.42). */
interface NamedRule {
  /** `rules.deny.<n>` or `rules.allow.<n>`: the rule's place in its list, as the person wrote the list. */
  readonly id: string;
  /** The rule's own words, exactly as written (`run_command(git push*)`). */
  readonly spec: string;
  readonly compiled: Compiled;
}

/** What the rules said about one call, and which rule said it (null with `none`). */
export interface RuleRuling {
  readonly verdict: RuleVerdict;
  readonly rule: { readonly id: string; readonly spec: string } | null;
}

/** The host tools each runtime tool runs, so a rule written for `fs.write` also catches `write_file`. */
export const HOST_TOOLS_OF: Readonly<Record<string, readonly string[]>> = {
  read_file: ['fs.read'],
  write_file: ['fs.write', 'fs.stat'],
  edit_file: ['fs.edit', 'fs.stat'],
  glob: ['fs.glob'],
  grep: ['fs.grep'],
  list_dir: ['fs.list'],
  run_command: ['cmd.run', 'proc.spawn'],
  read_process_output: ['proc.read'],
  kill_process: ['proc.kill'],
  list_processes: ['proc.list'],
  wait_for_process: ['proc.wait'],
  read_image: ['fs.readImage'],
  read_notebook: ['fs.read'],
  edit_notebook: ['fs.read', 'fs.write'],
  // The browser runs as commands of its helper (../browser/): a rule on commands covers it.
  browser_open: ['fs.stat', 'fs.write', 'proc.spawn', 'cmd.run', 'fs.readImage'],
  browser_act: ['fs.stat', 'fs.write', 'cmd.run', 'fs.readImage'],
  browser_close: ['fs.stat', 'fs.write', 'cmd.run'],
};

const COMMAND_RULE = /^([A-Za-z_.]+)\((.+)\)$/;

function commandRegExp(pattern: string): RegExp {
  const trimmed = pattern.trim();
  if (trimmed.includes('*')) {
    const body = trimmed
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*');
    return new RegExp(`^${body}$`, 's');
  }
  const escaped = trimmed.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}(?:\\s.*)?$`, 's');
}

function compile(specs: readonly string[], known: ReadonlySet<string>, folders: ReadonlySet<string>): Compiled {
  const names = new Set<string>();
  const families: string[] = [];
  const commands: CommandRule[] = [];
  for (const spec of specs) {
    const command = COMMAND_RULE.exec(spec);
    if (command !== null) {
      const named = command[1] ?? '';
      commands.push({ tools: [named, ...(HOST_TOOLS_OF[named] ?? [])], pattern: commandRegExp(command[2] ?? '') });
    } else if (spec in HOST_GROUPS) {
      for (const tool of HOST_GROUPS[spec as keyof typeof HOST_GROUPS]) names.add(tool);
    } else if (spec.endsWith('.*')) {
      families.push(spec.slice(0, -1));
    } else if (folders.has(spec) || known.has(spec)) {
      names.add(spec);
    } else {
      throw new Error(`unknown tool, group or family in a rule: ${spec}`);
    }
  }
  return { names, families, commands };
}

export interface ToolRules {
  /** What the rules say about one call: its tool's name, folder and (for commands) its command line. */
  judge(tool: { readonly name: string; readonly folder: string }, target: string): RuleVerdict;
  /** The same ruling, naming the rule that made it: the first deny that matches, else the first allow. */
  explain(tool: { readonly name: string; readonly folder: string }, target: string): RuleRuling;
}

/** The runtime tools a rule may name: every catalogue tool, and the host tool names they run. */
export function createToolRules(
  specs: ToolRuleSpecs,
  catalogue: readonly { readonly name: string; readonly folder: string }[],
): ToolRules {
  const known = new Set<string>(catalogue.map((tool) => tool.name));
  for (const hosts of Object.values(HOST_TOOLS_OF)) for (const host of hosts) known.add(host);
  const folders = new Set(catalogue.map((tool) => tool.folder));
  const named = (list: 'allow' | 'deny', from: readonly string[]): readonly NamedRule[] =>
    from.map((spec, index) => ({
      id: `rules.${list}.${String(index)}`,
      spec,
      compiled: compile([spec], known, folders),
    }));
  const allow = named('allow', specs.allow);
  const deny = named('deny', specs.deny);

  const identities = (tool: { readonly name: string; readonly folder: string }): readonly string[] => [
    tool.name,
    tool.folder,
    ...(HOST_TOOLS_OF[tool.name] ?? []),
  ];
  const matches = (
    rules: Compiled,
    tool: { readonly name: string; readonly folder: string },
    target: string,
  ): boolean => {
    const ids = identities(tool);
    if (ids.some((id) => rules.names.has(id))) return true;
    if (ids.some((id) => rules.families.some((family) => id.startsWith(family)))) return true;
    return rules.commands.some(
      (rule) => rule.tools.some((named) => ids.includes(named)) && rule.pattern.test(target.trim()),
    );
  };
  const explain = (tool: { readonly name: string; readonly folder: string }, target: string): RuleRuling => {
    const denied = deny.find((rule) => matches(rule.compiled, tool, target));
    if (denied !== undefined) return { verdict: 'deny', rule: { id: denied.id, spec: denied.spec } };
    const allowed = allow.find((rule) => matches(rule.compiled, tool, target));
    if (allowed !== undefined) return { verdict: 'allow', rule: { id: allowed.id, spec: allowed.spec } };
    return { verdict: 'none', rule: null };
  };
  return {
    judge: (tool, target) => explain(tool, target).verdict,
    explain,
  };
}
