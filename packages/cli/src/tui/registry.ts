/** The slash commands this CLI offers: the registry entries offered on the `cli` surface (no I/O, no React). */
import type { CommandId, NamingStyle } from '@cuckcode/ui/commands';
import { commands } from '@cuckcode/ui/commands';
import { cli, fill } from '../copy.ts';

/** THE registry (packages/ui/src/commands): the composer and chat read the same one; this surface runs what it binds. */
export const CLI_COMMANDS = commands.forSurface('cli');

/** The command ids this CLI runs (a registry entry offered on `cli` and handled in `runSlash`). */
export type SlashCommand = CommandId;

/** The names to offer (completion, help): one alias per command, in the person's naming style; both always work. */
export function slashNames(style: NamingStyle): readonly string[] {
  return CLI_COMMANDS.map((definition) => definition.aliases[style]);
}

/** A command as the person types it in their naming style (`/aftercare`), or its id when it is not on this surface. */
export function slashName(id: CommandId, style: NamingStyle): string {
  const definition = CLI_COMMANDS.find((candidate) => candidate.id === id);
  return `/${definition?.aliases[style] ?? id}`;
}

/** One line about a command, at its registry id in the CLI copy (a missing one is a programming error). */
export function describeCommand(id: string, name: string): string {
  let node: unknown = cli.slash.descriptions;
  for (const segment of id.split('.')) node = (node as Readonly<Record<string, unknown>> | undefined)?.[segment];
  if (typeof node !== 'string') throw new Error(`cli copy: no slash.descriptions for ${id}`);
  return fill(node, { name });
}
