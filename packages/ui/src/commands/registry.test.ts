import { describe, expect, it, vi } from 'vitest';
import {
  checkCommandDefinitions,
  CommandDefinitionError,
  createCommandRegistry,
  type CommandDefinition,
} from './index.ts';

const model: CommandDefinition = {
  id: 'model.select',
  aliases: { cuck: 'bulls', standard: 'model' },
  titleKey: 'model.select.title',
  descriptionKey: 'model.select.description',
  surfaces: ['composer', 'chat', 'cli'],
  args: { kind: 'text', optional: true },
};
const stop: CommandDefinition = {
  id: 'run.stop',
  aliases: { cuck: 'safeword', standard: 'stop' },
  titleKey: 'run.stop.title',
  descriptionKey: 'run.stop.description',
  surfaces: ['composer', 'cli'],
  args: { kind: 'none' },
};

describe('createCommandRegistry', () => {
  it('resolves a command by either alias, with or without the slash', () => {
    const registry = createCommandRegistry([model, stop]);
    expect(registry.resolve('/bulls')?.id).toBe('model.select');
    expect(registry.resolve('model')?.id).toBe('model.select');
    expect(registry.resolve('/STOP')?.id).toBe('run.stop');
    expect(registry.resolve('/nope')).toBeUndefined();
    expect(registry.aliasFor('run.stop', 'cuck')).toBe('safeword');
    expect(registry.forSurface('chat').map((d) => d.id)).toEqual(['model.select']);
  });

  it('runs what the host bound on that surface, and nothing elsewhere', async () => {
    const registry = createCommandRegistry([model]);
    const handler = vi.fn();
    const unbind = registry.bind('model.select', 'cli', handler);
    const invocation = { id: 'model.select', alias: 'bulls', text: 'opus', surface: 'cli' } as const;
    expect(await registry.run(invocation)).toBe(true);
    expect(await registry.run({ ...invocation, surface: 'chat' })).toBe(false);
    expect(() => registry.bind('model.select', 'cli', vi.fn())).toThrow(/already bound/);
    unbind();
    expect(await registry.run(invocation)).toBe(false);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('refuses definitions with a shared alias, a repeated id, a bad alias or no surface', () => {
    const clash: CommandDefinition = { ...stop, id: 'session.stop', aliases: { cuck: 'bulls', standard: 'halt' } };
    expect(checkCommandDefinitions([model, clash])).toEqual([
      { kind: 'duplicate-alias', alias: 'bulls', ids: ['model.select', 'session.stop'] },
    ]);
    expect(checkCommandDefinitions([model, model]).map((issue) => issue.kind)).toContain('duplicate-id');
    expect(
      checkCommandDefinitions([{ ...stop, aliases: { cuck: '/Bad', standard: 'stop' }, surfaces: [] }]).map(
        (issue) => issue.kind,
      ),
    ).toEqual(['no-surface', 'invalid-alias']);
    expect(() => createCommandRegistry([model, clash])).toThrow(CommandDefinitionError);
  });

  it('accepts one alias for both styles', () => {
    const same: CommandDefinition = { ...stop, aliases: { cuck: 'stop', standard: 'stop' } };
    expect(checkCommandDefinitions([same])).toEqual([]);
  });
});
