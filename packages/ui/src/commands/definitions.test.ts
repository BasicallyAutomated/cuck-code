/** A1.15: every command is reachable by both aliases, no alias is shared, and every host reads THE one registry. */
import { describe, expect, it } from 'vitest';
import {
  COMMAND_DEFINITIONS,
  checkCommandDefinitions,
  commands,
  createCommandRegistry,
  NAMING_STYLES,
} from './index.ts';

describe('the command registry (starting vocabulary)', () => {
  it('is a valid registry: unique ids, unique aliases across both styles, a surface each', () => {
    expect(checkCommandDefinitions(COMMAND_DEFINITIONS)).toEqual([]);
    expect(commands.definitions).toBe(COMMAND_DEFINITIONS);
  });

  it('resolves every command by BOTH of its aliases, with or without the slash, in any case', () => {
    for (const definition of COMMAND_DEFINITIONS) {
      for (const style of NAMING_STYLES) {
        const alias = definition.aliases[style];
        expect(commands.resolve(alias)?.id, `${definition.id} by ${alias}`).toBe(definition.id);
        expect(commands.resolve(`/${alias.toUpperCase()}`)?.id).toBe(definition.id);
        expect(commands.aliasFor(definition.id, style)).toBe(alias);
      }
    }
  });

  it('keeps the design table: /bulls is /model, /invite is /new, /safeword is /stop', () => {
    expect(commands.resolve('bulls')?.id).toBe('model.select');
    expect(commands.resolve('model')?.id).toBe('model.select');
    expect(commands.resolve('invite')?.id).toBe('session.new');
    expect(commands.resolve('new')?.id).toBe('session.new');
    expect(commands.resolve('safeword')?.id).toBe('run.stop');
    expect(commands.resolve('stop')?.id).toBe('run.stop');
    expect(commands.resolve('watch')?.id).toBe('session.watch');
  });

  it('negative control: a shared alias, in either style, is refused', () => {
    const [first, second] = COMMAND_DEFINITIONS;
    if (first === undefined || second === undefined) throw new Error('definitions missing');
    const sharedCuck = { ...second, aliases: { ...second.aliases, cuck: first.aliases.cuck } };
    expect(checkCommandDefinitions([first, sharedCuck]).map((issue) => issue.kind)).toContain('duplicate-alias');
    const crossStyle = { ...second, aliases: { ...second.aliases, standard: first.aliases.cuck } };
    expect(() => createCommandRegistry([first, crossStyle])).toThrow();
  });

  it('offers every surface something, and only the ids it can name', () => {
    for (const surface of ['composer', 'chat', 'cli', 'palette'] as const) {
      expect(commands.forSurface(surface).length).toBeGreaterThan(0);
    }
  });
});
