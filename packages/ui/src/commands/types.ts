/**
 * The command registry's shape (A1.15; docs/design/DESIGN.md § Naming styles): ONE registry shared by the IDE
 * composer, LLM Chat (`@cuckcode/chat-ui`) and the CLI. Dependency-free (no React), published as
 * `@cuckcode/ui/commands`, so the CLI imports the same definitions.
 *
 * A command is data: a stable id and one alias per naming style (`model.select` is `/bulls` in cuck style and
 * `/model` in standard), both always accepted. What it DOES is bound by each host (`bind`), because the composer,
 * the chat and the CLI run it differently.
 */

/** The naming styles (A1.14): cuck by default, standard where a person, an organization lock or a hub says so. */
export type NamingStyle = 'cuck' | 'standard';
export const NAMING_STYLES: readonly NamingStyle[] = ['cuck', 'standard'];

/** Stable, dotted, never renamed (`model.select`, `session.new`, `run.stop`). */
export type CommandId = `${string}.${string}`;

/** Where a command may be offered. */
export type CommandSurface = 'composer' | 'chat' | 'cli' | 'palette';

/** What follows the alias: nothing, free text (`/remember the build is slow`) or one argument from a list. */
export type CommandArgs = { readonly kind: 'none' } | { readonly kind: 'text'; readonly optional: boolean };

export interface CommandDefinition {
  readonly id: CommandId;
  /**
   * The slash alias per style, without the slash, lower-case, `[a-z0-9-]` (`bulls`, `model`). The two may be equal.
   * No alias is shared by two commands in either style.
   */
  readonly aliases: Readonly<Record<NamingStyle, string>>;
  /** String keys (resolved through the host's strings adapter under the `commands` namespace). */
  readonly titleKey: string;
  readonly descriptionKey: string;
  readonly surfaces: readonly CommandSurface[];
  readonly args: CommandArgs;
}

/** What a host passes to a handler when a command runs. */
export interface CommandInvocation {
  readonly id: CommandId;
  /** The alias typed (either style), or null when run from a menu. */
  readonly alias: string | null;
  /** The text after the alias (trimmed; '' when none). */
  readonly text: string;
  readonly surface: CommandSurface;
}

export type CommandHandler = (invocation: CommandInvocation) => void | Promise<void>;

/** A registry problem found when it is built (each is a programming error in the definitions). */
export type CommandDefinitionIssue =
  | { readonly kind: 'duplicate-id'; readonly id: CommandId }
  | { readonly kind: 'duplicate-alias'; readonly alias: string; readonly ids: readonly [CommandId, CommandId] }
  | { readonly kind: 'invalid-alias'; readonly id: CommandId; readonly alias: string }
  | { readonly kind: 'no-surface'; readonly id: CommandId };

export interface CommandRegistry {
  readonly definitions: readonly CommandDefinition[];
  get(id: CommandId): CommandDefinition | undefined;
  /** By alias in EITHER style (with or without its leading slash). */
  resolve(alias: string): CommandDefinition | undefined;
  /** The alias to show a person in their style. */
  aliasFor(id: CommandId, style: NamingStyle): string | undefined;
  /** The commands a surface offers. */
  forSurface(surface: CommandSurface): readonly CommandDefinition[];
  /** A host binds what a command does on its surface; returns the unbind. One handler per id and surface. */
  bind(id: CommandId, surface: CommandSurface, handler: CommandHandler): () => void;
  /** Runs the bound handler; false when nothing is bound there. */
  run(invocation: CommandInvocation): Promise<boolean>;
}
