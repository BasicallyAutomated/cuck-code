/**
 * `@cuckcode/ui/commands`: build the one command registry from its definitions (./types.ts). The definitions
 * themselves (the starting vocabulary) are A1.15's; this is the shape every surface reads.
 */
import type {
  CommandDefinition,
  CommandDefinitionIssue,
  CommandHandler,
  CommandId,
  CommandInvocation,
  CommandRegistry,
  CommandSurface,
} from './types.ts';
import { NAMING_STYLES } from './types.ts';

const ALIAS = /^[a-z0-9][a-z0-9-]*$/;

/** Every problem in a set of definitions (empty: they make a valid registry). */
export function checkCommandDefinitions(definitions: readonly CommandDefinition[]): CommandDefinitionIssue[] {
  const issues: CommandDefinitionIssue[] = [];
  const ids = new Set<CommandId>();
  const aliasOwner = new Map<string, CommandId>();
  for (const definition of definitions) {
    if (ids.has(definition.id)) issues.push({ kind: 'duplicate-id', id: definition.id });
    ids.add(definition.id);
    if (definition.surfaces.length === 0) issues.push({ kind: 'no-surface', id: definition.id });
    for (const alias of new Set(NAMING_STYLES.map((style) => definition.aliases[style]))) {
      if (!ALIAS.test(alias)) issues.push({ kind: 'invalid-alias', id: definition.id, alias });
      const owner = aliasOwner.get(alias);
      if (owner !== undefined && owner !== definition.id) {
        issues.push({ kind: 'duplicate-alias', alias, ids: [owner, definition.id] });
      } else {
        aliasOwner.set(alias, definition.id);
      }
    }
  }
  return issues;
}

export class CommandDefinitionError extends Error {
  readonly issues: readonly CommandDefinitionIssue[];
  constructor(issues: readonly CommandDefinitionIssue[]) {
    super(`@cuckcode/ui/commands: invalid definitions: ${JSON.stringify(issues)}`);
    this.name = 'CommandDefinitionError';
    this.issues = issues;
  }
}

/** The registry over `definitions`; throws CommandDefinitionError when they are not valid. */
export function createCommandRegistry(definitions: readonly CommandDefinition[]): CommandRegistry {
  const issues = checkCommandDefinitions(definitions);
  if (issues.length > 0) throw new CommandDefinitionError(issues);
  const byId = new Map(definitions.map((definition) => [definition.id, definition]));
  const byAlias = new Map<string, CommandDefinition>();
  for (const definition of definitions) {
    for (const style of NAMING_STYLES) byAlias.set(definition.aliases[style], definition);
  }
  const handlers = new Map<string, CommandHandler>();
  const key = (id: CommandId, surface: CommandSurface): string => `${surface}\u0000${id}`;

  return {
    definitions,
    get: (id) => byId.get(id),
    resolve: (alias) => byAlias.get(alias.replace(/^\//, '').toLowerCase()),
    aliasFor: (id, style) => byId.get(id)?.aliases[style],
    forSurface: (surface) => definitions.filter((definition) => definition.surfaces.includes(surface)),
    bind(id, surface, handler) {
      if (!byId.has(id)) throw new Error(`@cuckcode/ui/commands: no command '${id}'`);
      const slot = key(id, surface);
      if (handlers.has(slot)) throw new Error(`@cuckcode/ui/commands: '${id}' is already bound on ${surface}`);
      handlers.set(slot, handler);
      return () => {
        if (handlers.get(slot) === handler) handlers.delete(slot);
      };
    },
    async run(invocation: CommandInvocation) {
      const handler = handlers.get(key(invocation.id, invocation.surface));
      if (handler === undefined) return false;
      await handler(invocation);
      return true;
    },
  };
}
