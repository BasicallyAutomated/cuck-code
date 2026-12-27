/** Every panel of the Code tab has its name in a catalog the tab loads: one that is not loaded shows its key instead. */
import { describe, expect, it } from 'vitest';
import { enCore } from '../../../../src/copy/en/core.ts';
import { feature } from '../../../../src/features/code/feature.ts';
import * as lanes from '../../../../src/features/code/panels/lanes.ts';

const read = (catalog: unknown, key: string): unknown =>
  key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], catalog);

describe('the Code tab’s panel names', () => {
  it('are in the start-up catalog or one the tab loads', async () => {
    const catalogs: readonly unknown[] = [enCore, await feature.copy?.()];
    const missing = Object.values(lanes).flatMap((panel) => {
      let key = '';
      panel.label(((asked: string) => (key = asked)) as unknown as Parameters<typeof panel.label>[0]);
      return catalogs.some((catalog) => typeof read(catalog, key) === 'string') ? [] : [key];
    });
    expect(missing).toEqual([]);
  });
});
