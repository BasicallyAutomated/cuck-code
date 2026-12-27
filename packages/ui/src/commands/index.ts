/** `@cuckcode/ui/commands`: the registry shape, its builder, the naming-style resolver and THE registry (./definitions.ts). */
export type * from './types.ts';
export { NAMING_STYLES } from './types.ts';
export { checkCommandDefinitions, CommandDefinitionError, createCommandRegistry } from './registry.ts';
export * from './style.ts';
export { COMMAND_DEFINITIONS, COMMAND_IDS, commands } from './definitions.ts';
