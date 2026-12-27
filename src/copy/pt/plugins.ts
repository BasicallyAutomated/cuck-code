/** Portuguese: the `plugins` module of the English catalog, translated (same keys; standard naming style). */
import type { Catalog } from '../en/index.ts';
import type { Translation } from '../types.ts';

export const plugins = {
  data: '{value}',
  notice: '{plugin}',
  failed: 'O {plugin} não conseguiu fazer isso. Tente novamente ou desative o plugin em Integrações.',
  panelTitle: '{panel} · {plugin}',
  settingsBy: 'Do plugin {plugin}',
  paletteGroup: 'Plugins',
} as const satisfies Translation<Catalog['plugins']>;
