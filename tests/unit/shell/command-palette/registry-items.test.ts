/**
 * A1.14: the palette lists the one command registry in the person's naming style (both aliases stay searchable).
 */
import { describe, expect, it } from 'vitest';
import { commands, NAMING_STYLES, styledKey, type NamingStyle } from '@cuckcode/ui/commands';
import { registryPaletteItems } from '../../../../src/app/shell/command-palette/registry-items.ts';
import { en } from '../../../../src/copy/en/index.ts';

function textAt(key: string): string {
  const value = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], en);
  if (typeof value !== 'string') throw new Error(`no text at ${key}`);
  return value;
}
const styledIn = (style: NamingStyle) => (key: never) => textAt(styledKey(key, style));

describe('the palette reads the command registry', () => {
  it('lists every palette-surface command, titled and hinted in the style', () => {
    for (const style of NAMING_STYLES) {
      const items = registryPaletteItems(commands, style, styledIn(style));
      expect(items.map((entry) => entry.commandId)).toEqual(commands.forSurface('palette').map((d) => d.id));
      for (const { commandId, item } of items) {
        const alias = commands.aliasFor(commandId, style);
        expect(alias, `${commandId} has a ${style} alias`).toBeTypeOf('string');
        expect(item.hint).toBe(`/${alias ?? ''}`);
        expect(item.title).toBe(textAt(`commands.${commandId}.title.${style}`));
        expect(item.keywords).toEqual([commands.aliasFor(commandId, 'cuck'), commands.aliasFor(commandId, 'standard')]);
      }
    }
  });

  it('the two styles differ where the registry says they do (model.select: /bulls vs /model)', () => {
    const pick = (style: NamingStyle) =>
      registryPaletteItems(commands, style, styledIn(style)).find((entry) => entry.commandId === 'model.select');
    expect(pick('cuck')?.item.hint).toBe('/bulls');
    expect(pick('standard')?.item.hint).toBe('/model');
    expect(pick('cuck')?.item.title).not.toBe(pick('standard')?.item.title);
  });
});
