/**
 * The composer's half of the command registry (A1.15): what a person typed, read as a command of
 * `@cuckcode/ui/commands`. The registry is THE one the CLI and the chat read (../../commands/definitions.ts), so an
 * alias works the same everywhere, in either naming style.
 *
 * A message is a command when it starts with `/` and an alias offered on the `composer` surface, followed by nothing
 * or by the command's text. Anything else is a message: a word that is no command (`/tmp is full`), a command offered
 * only elsewhere (`/leave` is the CLI's), a command that takes no text followed by text (`/help me with this` is a
 * question), or a `/` that does not start the message.
 */
import { commands as registry } from '../../commands/definitions.ts';
import type { CommandInvocation, CommandRegistry, CommandSurface } from '../../commands/types.ts';

const SURFACE: CommandSurface = 'composer';

/** The command `text` names on the composer, or null when it is a message. */
export function composerCommand(text: string, commands: CommandRegistry = registry): CommandInvocation | null {
  const match = /^\/([^\s/]+)(?:\s+([\s\S]*))?$/u.exec(text.trim());
  if (match === null) return null;
  const alias = match[1] ?? '';
  const rest = (match[2] ?? '').trim();
  const definition = commands.resolve(alias);
  if (!definition?.surfaces.includes(SURFACE)) return null;
  if (definition.args.kind === 'none' && rest !== '') return null;
  return { id: definition.id, alias: alias.toLowerCase(), text: rest, surface: SURFACE };
}
